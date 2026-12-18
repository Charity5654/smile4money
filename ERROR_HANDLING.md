# Error handling

Use the handling strategy that matches the layer; do not log, return, and throw
the same failure at every layer.

| Layer | Convention |
| --- | --- |
| Validation and expected domain outcomes | Return a typed result or validation details. At an HTTP boundary, respond with the appropriate 4xx status. Do not use exceptions for normal invalid input. |
| Services and helpers | Throw or reject with an `Error` when an operation cannot complete. Preserve the original error when adding context. Do not log and rethrow; let the handling boundary decide whether it needs to log. |
| HTTP and UI boundaries | Catch failures when the layer can translate them into an HTTP response or user-visible state. Return a safe message and avoid exposing internal details. |
| Background work and event handlers | Handle rejected promises explicitly. Log unexpected failures when there is no caller to report them to; do not silently discard errors. |
| Rust contracts | Return recoverable failures as `Result` values using the contract's error type. Reserve panics for unrecoverable programmer errors. |

In all TypeScript code, catch values as `unknown` and narrow before reading
properties. Throw `Error` instances, not strings or arbitrary values. Catch
blocks must either recover, translate, or report the failure; do not leave them
empty or catch only to rethrow unchanged.

The frontend ESLint configuration enforces the TypeScript rules above. Apply
the same conventions in backend TypeScript; the backend currently has no lint
task.
