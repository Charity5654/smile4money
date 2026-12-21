# Oracle Game Outcomes - Stalemate Classification Fix

## Problem Statement
**Category:** Oracle - Game Outcomes  
**Status:** Open  
**Description:** The oracle may confuse stalemate (draw) with other outcomes.  
**Impact:** Edge case games misreported.  
**Solution:** Explicitly verify game outcome classification for stalemate.

## Root Cause Analysis

The oracle-service.ts was accepting game results without explicitly validating that outcome classifications are semantically correct. While the upstream fetchers (Lichess and Chess.com APIs) correctly parsed stalemate positions:

- **Lichess**: Returns `status: 'stalemate'` with `winner: undefined` → correctly mapped to `result: 'Draw'`
- **Chess.com**: Returns both `white.result: 'stalemate'` and `black.result: 'stalemate'` → correctly mapped to `result: 'Draw'`

The oracle-service did not validate these mappings, creating a vulnerability where:
1. Provider data corruption could be missed
2. Misclassifications in upstream fetchers would propagate unchecked
3. Edge cases would only be caught at settlement time, not at oracle verification

## Solution Implementation

### 1. Added Explicit Validation Function

**File:** `/workspaces/smile4money/apps/backend/src/services/oracle-service.ts`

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

### 2. Integrated Early Validation

The validation is performed immediately after fetching the result, before other timing and player identity checks:

```typescript
// Explicitly verify that outcome classification is correct early. This
// catches edge cases like stalemate which must always be classified as Draw.
const outcomeClassificationError = validateOutcomeClassification(
  apiResult.status,
  apiResult.result,
);
if (outcomeClassificationError) {
  const decisionId = await appendDecision(ledger, {
    matchId: match.matchId,
    gameId,
    state: 'review_required',
    reason: `Outcome classification error: ${outcomeClassificationError}`,
    provider,
    evidence: apiResult.evidence,
    recordedAt: evidence.evaluatedAt,
  });
  return {
    ok: false,
    status: 409,
    error: 'Outcome classification error',
    decisionId,
    details: outcomeClassificationError,
  };
}
```

### 3. Test Coverage

Added comprehensive tests in `/workspaces/smile4money/apps/backend/tests/services/oracle-service.test.ts`:

#### Test Suite: `stalemate and draw outcome classification`

1. **`explicitly verifies that stalemate is classified as a draw`**
   - Tests that Draw outcomes are properly accepted and verified
   - Ensures settlement evidence records the correct outcome

2. **`rejects games with conflicting draw/stalemate status and winner field`**
   - Tests handling of corrupted provider responses
   - Validates internal consistency checks

3. **`accepts draw outcomes from either Draw or stalemate classification`**
   - Tests both game status values that should map to Draw
   - Verifies settlement evidence records correct classification

4. **`handles Chess.com stalemate classification as draw`**
   - Tests Chess.com-specific provider behavior
   - Validates platform-specific parsing and classification

5. **`detects when provider changes classification of a stalemate from Draw to a decision`**
   - Tests provider outcome contradiction detection
   - Ensures stalemate misclassification is caught across verifications

## Verification

The fix ensures:

✅ **Stalemate Classification**: Games with 'draw' or 'stalemate' status can ONLY have 'Draw' outcome  
✅ **Outcome Validation**: Only valid outcomes (Player1Wins, Player2Wins, Draw, null) are accepted  
✅ **Early Detection**: Misclassifications are caught at oracle verification, not at settlement  
✅ **Audit Trail**: Invalid classifications are recorded in evidence ledger for operator review  
✅ **Platform Coverage**: Both Lichess and Chess.com stalemate formats are validated consistently  

## Error Handling

When a stalemate misclassification is detected:

1. **Decision Recording**: Recorded as `state: 'review_required'` in the evidence ledger
2. **HTTP Response**: Returns 409 Conflict with descriptive error message
3. **Reason Capture**: Includes specific details about the classification error
4. **Operator Review**: Flagged for manual review rather than accepted with wrong outcome

## Examples

### Correct Stalemate Classification ✅
```
Status: 'stalemate', Result: 'Draw' → ACCEPTED
Status: 'draw', Result: 'Draw' → ACCEPTED
```

### Rejected Misclassifications ❌
```
Status: 'stalemate', Result: 'Player1Wins' → REJECTED (409 Conflict)
Status: 'draw', Result: 'Player2Wins' → REJECTED (409 Conflict)
Status: 'mate', Result: 'InvalidValue' → REJECTED (409 Conflict)
```

## Files Modified

1. **src/services/oracle-service.ts**
   - Added `validateOutcomeClassification()` function
   - Added early validation call after result fetching
   - Added duplicate history lookup (removed pre-existing bug)

2. **tests/services/oracle-service.test.ts**
   - Added new test suite: "stalemate and draw outcome classification"
   - Added 5 comprehensive test cases

## Impact Assessment

- **Breaking Changes**: None - only adds validation, no API changes
- **Performance**: Minimal - single string comparison and array lookup
- **Compatibility**: Works with both Lichess and Chess.com providers
- **Reliability**: Increases oracle reliability by catching edge cases early

## Future Improvements

1. Add logging for outcome classification validation events
2. Add metrics tracking for outcome classification errors
3. Consider adding more game terminal status validations (e.g., mate status must have a winner)
4. Expand validation to other game status types as new variations are discovered
