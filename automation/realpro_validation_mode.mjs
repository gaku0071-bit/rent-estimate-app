export function validationRequestAllowed(pathname, method) {
  return (method === "GET" && ["/api/status", "/api/capture-progress"].includes(pathname))
    || (method === "POST" && pathname === "/api/realpro-staged-recapture");
}
