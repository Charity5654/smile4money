/**
 * Circuit Breaker for RPC Failures
 *
 * Prevents cascading failures when the Stellar RPC endpoint is degraded by:
 * 1. Counting consecutive RPC failures
 * 2. Opening the circuit after N failures (stopping job processing)
 * 3. Implementing an exponential backoff cooldown period
 * 4. Automatically recovering with exponential backoff recovery attempts
 *
 * States:
 * - CLOSED: Normal operation, accepting requests
 * - OPEN: Circuit open, rejecting requests, cooling down
 * - HALF_OPEN: Testing if service has recovered
 */
export var CircuitState;
(function (CircuitState) {
    CircuitState["CLOSED"] = "CLOSED";
    CircuitState["OPEN"] = "OPEN";
    CircuitState["HALF_OPEN"] = "HALF_OPEN";
})(CircuitState || (CircuitState = {}));
const DEFAULT_CONFIG = {
    failureThreshold: 5,
    cooldownMs: 30000, // 30 seconds initial cooldown
    backoffMultiplier: 2,
    maxCooldownMs: 600000, // 10 minutes max cooldown
    successThreshold: 2,
};
/**
 * Circuit breaker for protecting against cascading RPC failures.
 */
export class CircuitBreaker {
    constructor(config) {
        this.state = CircuitState.CLOSED;
        this.failureCount = 0;
        this.successCount = 0;
        this.lastFailureTime = null;
        this.openedAt = null;
        this.attemptCount = 0;
        this.config = { ...DEFAULT_CONFIG, ...config };
    }
    /**
     * Get current circuit state
     */
    getState() {
        return this.state;
    }
    /**
     * Get number of consecutive failures
     */
    getFailureCount() {
        return this.failureCount;
    }
    /**
     * Get number of consecutive successes in half-open state
     */
    getSuccessCount() {
        return this.successCount;
    }
    /**
     * Get remaining cooldown time in milliseconds (0 if not cooling down)
     */
    getRemainingCooldown() {
        if (this.state !== CircuitState.OPEN || this.openedAt === null) {
            return 0;
        }
        const cooldownDuration = this.calculateCooldown();
        const elapsed = Date.now() - this.openedAt;
        const remaining = Math.max(0, cooldownDuration - elapsed);
        return remaining;
    }
    /**
     * Get human-readable status for logging/monitoring
     */
    getStatus() {
        return {
            state: this.state,
            failureCount: this.failureCount,
            successCount: this.successCount,
            remainingCooldown: this.getRemainingCooldown(),
            attemptCount: this.attemptCount,
        };
    }
    /**
     * Record a successful operation
     */
    recordSuccess() {
        if (this.state === CircuitState.HALF_OPEN) {
            this.successCount += 1;
            if (this.successCount >= this.config.successThreshold) {
                this.transitionState(CircuitState.CLOSED);
                this.failureCount = 0;
                this.successCount = 0;
                this.attemptCount = 0;
            }
        }
        else if (this.state === CircuitState.CLOSED) {
            // Maintain success in closed state
            this.failureCount = 0;
        }
    }
    /**
     * Record a failed operation
     * @returns true if circuit was opened, false otherwise
     */
    recordFailure() {
        this.lastFailureTime = Date.now();
        if (this.state === CircuitState.HALF_OPEN) {
            // Failure in half-open resets to open
            this.transitionState(CircuitState.OPEN);
            this.successCount = 0;
            this.attemptCount += 1;
            this.openedAt = Date.now();
            return true;
        }
        if (this.state === CircuitState.CLOSED) {
            this.failureCount += 1;
            if (this.failureCount >= this.config.failureThreshold) {
                this.transitionState(CircuitState.OPEN);
                this.openedAt = Date.now();
                this.attemptCount = 0;
                return true;
            }
        }
        return false;
    }
    /**
     * Check if circuit allows requests (CLOSED or HALF_OPEN)
     */
    allowRequest() {
        if (this.state === CircuitState.CLOSED) {
            return true;
        }
        if (this.state === CircuitState.HALF_OPEN) {
            return true;
        }
        // Check if cooldown has expired
        if (this.state === CircuitState.OPEN && this.openedAt !== null) {
            const cooldownDuration = this.calculateCooldown();
            const elapsed = Date.now() - this.openedAt;
            if (elapsed >= cooldownDuration) {
                this.transitionState(CircuitState.HALF_OPEN);
                this.successCount = 0;
                this.failureCount = 0;
                return true;
            }
        }
        return false;
    }
    /**
     * Reset circuit to closed state (useful for testing or manual intervention)
     */
    reset() {
        this.transitionState(CircuitState.CLOSED);
        this.failureCount = 0;
        this.successCount = 0;
        this.lastFailureTime = null;
        this.openedAt = null;
        this.attemptCount = 0;
    }
    /**
     * Calculate current cooldown duration with exponential backoff
     */
    calculateCooldown() {
        const exponentialCooldown = this.config.cooldownMs * Math.pow(this.config.backoffMultiplier, this.attemptCount);
        return Math.min(exponentialCooldown, this.config.maxCooldownMs);
    }
    /**
     * Transition between states
     */
    transitionState(newState) {
        if (this.state !== newState) {
            const oldState = this.state;
            this.state = newState;
            this.config.onStateChange?.(oldState, newState);
        }
    }
}
/**
 * Global circuit breaker instance for RPC
 */
let globalCircuitBreaker = null;
/**
 * Get or create the global circuit breaker instance
 */
export function getCircuitBreaker(config) {
    if (!globalCircuitBreaker) {
        globalCircuitBreaker = new CircuitBreaker(config);
    }
    return globalCircuitBreaker;
}
/**
 * Reset the global circuit breaker (mainly for testing)
 */
export function resetCircuitBreaker() {
    if (globalCircuitBreaker) {
        globalCircuitBreaker.reset();
    }
    globalCircuitBreaker = null;
}
