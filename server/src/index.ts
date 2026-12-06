// The Express bootstrap (app wiring, MongoDB readiness loop, scheduler) is
// implemented in Phase 2 (T027). This entry exists so the workspace compiles
// during Phase 1 scaffolding; executing it fails explicitly instead of
// pretending to serve traffic.
throw new Error('Server bootstrap is not implemented yet — see Phase 2 (T027).');
