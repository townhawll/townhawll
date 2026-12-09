const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;

export function isSameAdminOrigin(request: Request) {
  const destination = new URL(request.url);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const authority = host && loopbackHost.exec(host);
  // Next can normalize a loopback hostname. Preserve the incoming local
  // authority only when the browser sends that exact host, scheme and port.
  if (
    authority &&
    loopbackHost.test(destination.hostname) &&
    (authority[1] ?? "") === destination.port
  )
    return origin === `${destination.protocol}//${host}`;
  return origin === destination.origin;
}
