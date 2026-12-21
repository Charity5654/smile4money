# Rate Limiter Unit Tests

## Overview

Comprehensive unit tests for the backend rate limiter, covering edge cases and ensuring robust operation under various scenarios. Tests are organized into two main files:

1. **`tests/services/rate-limiter.test.ts`** - Tests for the `RateLimiter` class (async task scheduler with rate limiting)
2. **`tests/services/rate-limit-store.test.ts`** - Tests for the `RateLimitStore` class (in-memory token-bucket implementation)

## Test Coverage

### RateLimiter (38 tests)

The `RateLimiter` class manages async work scheduling with token-based rate limiting and work queue management.

#### Initialization
- Full capacity on startup
- Empty queue initialization
- Configuration parameter storage

#### Token Consumption
- Immediate execution when tokens available
- One token consumed per scheduled work
- Queue behavior when tokens exhausted
- FIFO queue order maintenance

#### Token Refill
- Refill after interval elapses
- Respects capacity limits during refill
- Handles multiple refill intervals
- Correct calculations for partially depleted state

#### Edge Cases: Token Timing
- No premature refill if interval hasn't elapsed
- Rapid token checks without false refills
- Queued items process immediately after refill
- Handles timing variance

#### Async Work Execution
- Result propagation from async work
- Error handling and propagation
- Recovery after errors
- Long-running async operations
- Concurrent execution respecting token limits

#### Dynamic Limits
- Runtime capacity updates
- Refill interval modifications
- Refill amount adjustments
- Capping tokens at new capacity when reducing
- Multiple sequential updates

#### High-Volume Scenarios
- Burst requests at capacity
- Large queue buildup (100+ queued items)
- Graceful degradation with zero refill amount

#### State Consistency
- Multiple refill cycles maintain consistency
- Queue length never exceeds actual items
- Remaining tokens never exceed capacity

#### Special Cases
- Single-token bucket
- Large capacity (10,000 tokens)
- Very short refill intervals (10ms)
- Refill amount exceeding capacity

#### Error Resilience
- Promise rejection handling
- Undefined/null return values
- Cleanup after errors

---

### RateLimitStore (35 tests)

The `RateLimitStore` class implements a token-bucket rate limiter for HTTP clients (tracked by IP or user ID).

#### Initialization
- First request allowed with full capacity
- Full capacity reported for new clients
- Unknown clients treated as new

#### Token Consumption
- Token decrements on allowed requests
- Multiple clients tracked independently
- Denial when tokens exhausted
- Meaningful retry-after headers

#### Token Refill Timing
- Refills after interval elapses
- Respects capacity ceiling
- No refill before interval passes
- Multiple refill cycles
- Partial depletion calculations

#### Edge Cases: Token Timing Precision
- No premature refill behavior
- Accumulates multiple intervals correctly

#### Retry-After Calculation
- Accurate retry-after values
- Minimum of 1 second
- Decreasing values as time passes

#### High-Volume Scenarios
- Burst requests at capacity
- Many concurrent clients (100+)
- Tracking across 2× capacity requests

#### Cleanup & Memory Management
- Stale bucket cleanup
- Memory leak prevention with long-lived stores

#### Special Configurations
- Zero refill amount (disabled refill)
- Refill amount > capacity (correctly capped)
- Single-token bucket
- Large capacity (100,000 tokens)

#### Error Handling
- Undefined client IDs
- Empty string client IDs
- Very long client IDs (10,000+ chars)

#### Concurrent Access Patterns
- Concurrent isAllowed calls
- Concurrent getRemainingTokens calls
- Mixed concurrent access

#### State Invariants
- Remaining tokens never exceed capacity
- Denied requests have positive retry-after
- Smooth transitions between states

---

## Running the Tests

### Run all rate limiter tests:
```bash
npm test -- tests/services/rate-limiter.test.ts tests/services/rate-limit-store.test.ts
```

### Run individual test files:
```bash
# Just RateLimiter tests
npm test -- tests/services/rate-limiter.test.ts

# Just RateLimitStore tests
npm test -- tests/services/rate-limit-store.test.ts
```

### Run with verbose output:
```bash
npm test -- tests/services/rate-limiter*.test.ts --reporter=verbose
```

### Watch mode:
```bash
npm test:watch -- tests/services/rate-limiter
```

---

## Test Statistics

- **Total Tests**: 73
- **RateLimiter Tests**: 38
- **RateLimitStore Tests**: 35
- **Coverage Areas**: 
  - Token consumption and refill
  - Edge case timing precision
  - Queue management (FIFO)
  - Concurrent access patterns
  - Memory management
  - Error resilience
  - Special configurations
  - State invariants

---

## Key Edge Cases Covered

### Token Refill Timing
- **Interval precision**: Tests verify no refill occurs before the interval elapses, and that multiple intervals are accumulated correctly
- **Partial depletion**: Verifies correct calculation when capacity is not fully depleted before refill
- **Refill > capacity**: Ensures tokens are capped at capacity, not allowed to exceed

### Queue Management
- **FIFO ordering**: Guarantees requests are processed in queue order
- **Dynamic queue size**: Tests with queues of 5, 100, and 100+ items
- **Transition to exhaustion**: Verifies smooth behavior as tokens deplete and queue grows

### Concurrent Access
- **Thread safety**: Tests concurrent isAllowed and getRemainingTokens on the same client
- **Independent clients**: Verifies client isolation in concurrent scenarios
- **Mixed operations**: Concurrent reads and writes to same client

### Error Handling
- **Promise rejection**: Errors in async work propagate correctly
- **Recovery**: Limiter continues working after errors
- **Unusual inputs**: Very long client IDs, empty strings, undefined values

### Special Configurations
- **Zero refill**: Disabled refill (refillAmount=0) correctly prevents new tokens
- **Refill > capacity**: Large refill amounts properly cap at capacity
- **Single token**: Tests edge case of capacity=1
- **Large capacity**: 10,000 and 100,000 token buckets work correctly

---

## Implementation Notes

The tests validate that the rate limiter:

1. **Respects capacity limits**: Tokens never exceed configured capacity
2. **Provides accurate retry-after**: Clients get correct wait times
3. **Maintains client isolation**: Each client's bucket is independent
4. **Handles timing precision**: Refill intervals are honored accurately
5. **Cleans up resources**: Memory is reclaimed for stale clients
6. **Recovers gracefully**: Errors don't break the limiter
7. **Scales to high volume**: Handles 100+ concurrent clients and large queues

---

## Future Enhancements

Potential areas for additional testing:

- SQLite-backed store tests (requires sqlite3 dependency)
- Distributed rate limiting across multiple instances
- Per-tier rate limit configurations
- IP spoofing prevention with trusted proxies
- Integration tests with actual HTTP middleware
