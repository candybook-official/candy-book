export const dynamic = 'force-dynamic';

// Any /api address that doesn't exist answers in JSON (like the rest of the API), not with the 404 page.
function notFound() {
  return new Response(JSON.stringify({ error: 'No such endpoint', code: 'NOT_FOUND' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
