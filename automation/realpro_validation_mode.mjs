export function validationRequestAllowed(pathname, method) {
  return (method === "GET" && ["/api/status", "/api/capture-progress", "/api/latest-capture", "/api/realpro-staged-status", "/api/realpro-adoption-review", "/api/realpro-adoption-status"].includes(pathname))
    || (method === "POST" && ["/api/realpro-staged-recapture", "/api/realpro-adopt", "/api/realpro-adoption-recover"].includes(pathname));
}
