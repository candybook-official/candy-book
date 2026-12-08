/*
 * Turns a model's OpenAPI schema into the form Candybook shows: one entry per input the user can set,
 * plus what the model returns and what it can do. Shared by the server (validation) and tests.
 */

// Inputs we set ourselves, never shown.
export const SYSTEM_INPUTS = new Set(['sync_mode', 'enable_safety_checker', 'safety_tolerance', 'output_format', 'webhook_url', 'request_id']);

function deref(schema, root, depth = 0) {
  if (!schema || depth > 8) return schema ?? {};
  if (schema.$ref) {
    const path = String(schema.$ref).replace(/^#\//, '').split('/');
    let s = root;
    for (const p of path) s = s?.[p];
    return deref(s, root, depth + 1);
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length === 1) return { ...deref(schema.allOf[0], root, depth + 1), ...omit(schema, 'allOf') };
  return schema;
}
const omit = (o, k) => {
  const c = { ...o };
  delete c[k];
  return c;
};

/** The request / response schemas of the endpoint's POST. */
function bodySchemas(openapi, endpointId) {
  const paths = openapi?.paths ?? {};
  const want = `/${endpointId}`;
  const key = Object.keys(paths).find((p) => p === want) ?? Object.keys(paths).find((p) => paths[p]?.post?.requestBody && !/\/requests\//.test(p));
  const post = key ? paths[key].post : null;
  const req = deref(post?.requestBody?.content?.['application/json']?.schema, openapi);
  // The result schema is on the GET …/requests/{request_id} path in queue specs; fall back to the POST 200.
  const resKey = Object.keys(paths).find((p) => /\/requests\/\{request_id\}$/.test(p) && paths[p]?.get);
  const resSchema = resKey ? paths[resKey].get?.responses?.['200']?.content?.['application/json']?.schema : post?.responses?.['200']?.content?.['application/json']?.schema;
  return { req, res: deref(resSchema, openapi) };
}

const isImageKey = (k) => /(^|_)image_url$/.test(k) || /^(image|mask|reference|control|source|input|style)_?(image_?)?url$/.test(k) || k === 'image';
const isImagesKey = (k) => /image_urls$/.test(k) || /^(reference|input|style)_images$/.test(k);

function label(k, s) {
  if (s?.title) return String(s.title).slice(0, 60);
  return k.replace(/_/g, ' ').replace(/\burl\b/i, '').replace(/^\w/, (c) => c.toUpperCase()).trim();
}

/** One form field from a property schema, or null to skip it. */
function field(k, raw, root, required) {
  if (SYSTEM_INPUTS.has(k)) return { key: k, type: 'system' };
  const s = deref(raw, root);
  const any = (s.anyOf || s.oneOf || []).map((x) => deref(x, root));
  const base = { key: k, label: label(k, s), description: String(s.description || '').slice(0, 300), required };
  if (s.default !== undefined) base.default = s.default;
  if (k === 'loras') return { ...base, type: 'loras' };
  if (k === 'image_size' || (any.some((x) => x.properties?.width) && any.some((x) => x.enum))) {
    const enumOpt = any.find((x) => x.enum)?.enum ?? s.enum ?? [];
    return { ...base, type: 'size', options: enumOpt.map(String), custom: any.some((x) => x.properties?.width) || Boolean(s.properties?.width) };
  }
  if (isImagesKey(k) || (s.type === 'array' && isImageKey(k.replace(/s$/, '')))) return { ...base, type: 'images', max: s.maxItems ?? 10 };
  if (isImageKey(k) && (s.type === 'string' || !s.type)) return { ...base, type: 'image' };
  const t = s.type ?? any.find((x) => x.type && x.type !== 'null')?.type;
  const en = s.enum ?? any.find((x) => x.enum)?.enum;
  if (en) return { ...base, type: 'enum', options: en.map(String) };
  if (t === 'boolean') return { ...base, type: 'boolean' };
  if (t === 'integer' || t === 'number') {
    const src = s.type ? s : any.find((x) => x.type === t) ?? {};
    return { ...base, type: t, min: src.minimum ?? src.exclusiveMinimum, max: src.maximum ?? src.exclusiveMaximum, step: t === 'integer' ? 1 : src.multipleOf };
  }
  if (t === 'string') return { ...base, type: k === 'prompt' || k.endsWith('_prompt') || (s.maxLength ?? 0) > 300 ? 'text' : 'string', maxLength: s.maxLength };
  return null; // objects / arrays we can't present simply
}

/** { fields, required, outputs, flags: { takesImages, transparent, takesLoras } } */
export function parseModelSchema(openapi, endpointId) {
  const { req, res } = bodySchemas(openapi, endpointId);
  const props = req?.properties ?? {};
  const required = Array.isArray(req?.required) ? req.required : [];
  const fields = [];
  for (const [k, v] of Object.entries(props)) {
    const f = field(k, v, openapi, required.includes(k));
    if (f) fields.push(f);
  }
  // prompt first, then images, then the rest as the model lists them
  const rank = (f) => (f.type === 'system' ? 9 : f.key === 'prompt' ? 0 : f.type === 'image' || f.type === 'images' ? 1 : f.required ? 2 : 3);
  fields.sort((a, b) => rank(a) - rank(b));
  const outProps = res?.properties ?? {};
  const outputs = Object.keys(outProps);
  const bg = deref(props.background, openapi);
  const transparent =
    Boolean((bg.enum ?? (bg.anyOf || []).flatMap((x) => deref(x, openapi).enum ?? []))?.includes?.('transparent')) || 'transparent_background' in props;
  return {
    fields,
    required: required.filter((k) => !SYSTEM_INPUTS.has(k)),
    outputs,
    flags: {
      takesImages: fields.some((f) => f.type === 'image' || f.type === 'images'),
      transparent,
      takesLoras: 'loras' in props,
    },
  };
}

/** Known output fields that hold the run's images, in a result. Returns [{ url, width?, height? }]. */
export function outputImages(result) {
  if (!result || typeof result !== 'object') return [];
  const list = [];
  const push = (x) => {
    if (!x) return;
    if (typeof x === 'string' && /^(https?:|data:)/.test(x)) list.push({ url: x });
    else if (typeof x === 'object' && typeof x.url === 'string') list.push({ url: x.url, width: x.width, height: x.height, type: x.content_type });
  };
  if (Array.isArray(result.images)) result.images.forEach(push);
  else if (result.image) push(result.image);
  if (!list.length && Array.isArray(result.output)) result.output.forEach(push);
  return list;
}

/** A trained style's weights file in a training result. */
export function outputLora(result) {
  if (!result || typeof result !== 'object') return null;
  for (const k of ['diffusers_lora_file', 'lora_file', 'lora', 'model_file', 'weights_file']) {
    const v = result[k];
    if (v && typeof v === 'object' && typeof v.url === 'string') return v.url;
    if (typeof v === 'string' && /^https?:/.test(v)) return v;
  }
  return null;
}
