# Oracle Stalemate Classification Fix

## Issue
The oracle may confuse stalemate (draw) with other outcomes, leading to edge case games being misreported.

## Root Cause
The oracle-service.ts did not explicitly verify that game outcome classifications are correct, particularly for edge cases like stalemate which must always be classified as a Draw. While the fetchers (Lichess and Chess.com) correctly parsed stalemate as a draw outcome, the oracle service did not validate this classification before accepting the result.

## Solution
Added explicit outcome classification validation in `oracle-service.ts` to:

1. **Validate stalemate → Draw mapping**: When a game status is "draw" or "stalemate", the outcome MUST be classified as "Draw"
2. **Validate outcome values**: Ensure outcomes are one of the valid values: "Player1Wins", "Player2Wins", "Draw", or null
3. **Early validation**: Perform this validation immediately after fetching the result, before other timing checks

## Changes Made

### File: `/workspaces/smile4money/apps/backend/src/services/oracle-service.ts`

1. **Added validation function** (lines ~550-570):
```typescript
function validateOutcomeClassification(
  status: string,
  result: string | null,
): string | null {
  // Stalemate and draw statuses must always result in a Draw outcome
  if (['draw', 'stalemate'].includes(status.toLowerCase())) {
    if (result !== 'Draw') {
      return (
        `Game status is "${status}" but outcome is "${result}". ` +
        `Stalemate and draw outcomes must always be classified as "Draw".`
      );
    }
  }

  // If the result is not null, it must be a valid MatchResult value
  if (result !== null && !['Player1Wins', 'Player2Wins', 'Draw'].includes(result)) {
    return `Invalid outcome classification: "${result}". Must be one of: Player1Wins, Player2Wins, Draw, or null.`;
  }

  return null;
}
```

2. **Added early validation** (lines ~295-320):
   - Validates outcome classification immediately after fetching the result
   - Rejects games with misclassified stalemate outcomes
   - Records decision as 'review_required' in the evidence ledger
   - Returns HTTP 409 (Conflict) with descriptive error message

## Test Coverage

Added comprehensive test cases in `/workspaces/smile4money/apps/backend/tests/services/oracle-service.test.ts`:

1. **Stalemate classification verification**: Explicitly tests that stalemate is classified as Draw
2. **Draw outcome acceptance**: Tests that Draw outcomes are properly accepted and verified
3. **Chess.com stalemate handling**: Tests Chess.com-specific stalemate classification
4. **Provider outcome change detection**: Tests detection when provider changes stalemate classification from Draw to a decision (contradiction)

## Verification

The fix ensures:
- ✓ Stalemate games are always classified as 'Draw'
- ✓ Invalid outcome classifications are caught early
- ✓ Edge cases are flagged for operator review rather than accepted with incorrect classification
- ✓ Both Lichess and Chess.com stalemate formats are validated consistently

## Impact
- **Prevents misreporting**: Stalemate games can no longer be reported as wins
- **Improves oracle reliability**: Explicit validation catches classification errors early
- **Better audit trail**: Invalid classifications are recorded in the evidence ledger for operator review
