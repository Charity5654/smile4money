# Handicap Configuration Feature

## Overview

This document describes the handicap configuration feature added to Smile4Money, which enables creation of handicapped matches in addition to fair-play matches. This provides increased match variety by allowing players to wager on games with material or odds handicaps.

## Motivation

Previously, all matches were assumed to be fair-play with no handicaps. This limited match variety and use cases. The handicap feature addresses this by:

- Supporting **odds handicaps** (e.g., 2:1, 3:1 odds)
- Supporting **material handicaps** (e.g., one player missing material)
- Allowing flexible configuration of which player receives the handicap
- Providing optional descriptions for custom handicap arrangements
- Maintaining backward compatibility with fair-play matches

## Technical Implementation

### 1. Data Model Changes

The `Match` schema has been extended with the following optional fields:

```typescript
{
  handicapType?: string;      // 'none' (default), 'odds', or 'material'
  handicapValue?: number;     // Non-negative integer (e.g., odds multiplier or piece count)
  handicapSide?: string;      // 'player1', 'player2', or 'alternating'
  handicapDescription?: string; // Optional text description (max 500 chars)
}
```

### 2. Validation Logic

The `validateMatchInput` function has been enhanced to validate handicap configuration:

#### Rules:
- `handicapType` must be one of: `'none'`, `'odds'`, or `'material'` (case-insensitive)
- `handicapType` defaults to `'none'` if omitted
- When `handicapType !== 'none'`:
  - `handicapSide` is **required**
  - `handicapSide` must be one of: `'player1'`, `'player2'`, or `'alternating'` (case-insensitive)
  - `handicapValue` is optional but must be a non-negative integer if provided
  - `handicapDescription` is optional but must be under 500 characters if provided

### 3. Database Schema

The MongoDB schema includes indexed support for handicap queries and maintains backward compatibility:

```typescript
handicapType: { type: String, enum: ['none', 'odds', 'material'], default: 'none' },
handicapValue: { type: Number },
handicapSide: { type: String, enum: ['player1', 'player2', 'alternating'] },
handicapDescription: { type: String },
```

## API Usage

### Create a Fair-Play Match (No Change)

```json
POST /api/matches
{
  "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-123",
  "platform": "lichess"
}
```

### Create an Odds Handicap Match

```json
POST /api/matches
{
  "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-456",
  "platform": "lichess",
  "handicapType": "odds",
  "handicapValue": 2,
  "handicapSide": "player1",
  "handicapDescription": "Player 2 gives Player 1 2:1 odds"
}
```

### Create a Material Handicap Match

```json
POST /api/matches
{
  "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-789",
  "platform": "chessdotcom",
  "handicapType": "material",
  "handicapValue": 1,
  "handicapSide": "player2",
  "handicapDescription": "Player 2 plays without a pawn (a7)"
}
```

### Create a Match with Alternating Handicap

```json
POST /api/matches
{
  "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-101",
  "platform": "lichess",
  "handicapType": "material",
  "handicapValue": 2,
  "handicapSide": "alternating",
  "handicapDescription": "Players alternate who receives material handicap in each game"
}
```

### Create Batch Matches with Mixed Handicap Configurations

The batch endpoint also supports handicap configuration:

```json
POST /api/matches/batch
[
  {
    "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    "stakeAmount": 100,
    "token": "XLM",
    "gameId": "batch-game-1",
    "platform": "lichess"
  },
  {
    "player2": "GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    "stakeAmount": 100,
    "token": "XLM",
    "gameId": "batch-game-2",
    "platform": "lichess",
    "handicapType": "odds",
    "handicapValue": 3,
    "handicapSide": "player2"
  }
]
```

## Validation Examples

### Valid Requests

✅ Fair-play match (handicap fields omitted):
```json
{
  "player2": "...",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-fair",
  "platform": "lichess"
}
```

✅ Odds handicap with all fields:
```json
{
  "player2": "...",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-odds",
  "platform": "lichess",
  "handicapType": "odds",
  "handicapValue": 2,
  "handicapSide": "player1",
  "handicapDescription": "2:1 odds for player 1"
}
```

✅ Material handicap (minimal):
```json
{
  "player2": "...",
  "stakeAmount": 100,
  "token": "XLM",
  "gameId": "game-material",
  "platform": "lichess",
  "handicapType": "material",
  "handicapSide": "player2"
}
```

### Invalid Requests

❌ Invalid handicapType:
```json
{
  "handicapType": "draw",
  "handicapSide": "player1"
}
```
Error: `handicapType must be none, odds, or material`

❌ Missing handicapSide when handicapType is specified:
```json
{
  "handicapType": "odds",
  "handicapValue": 2
}
```
Error: `handicapSide is required when handicapType is specified`

❌ Negative handicapValue:
```json
{
  "handicapType": "odds",
  "handicapValue": -1,
  "handicapSide": "player1"
}
```
Error: `handicapValue must be a non-negative integer`

❌ handicapDescription exceeds 500 characters:
```json
{
  "handicapType": "material",
  "handicapSide": "player1",
  "handicapDescription": "[501+ characters]"
}
```
Error: `handicapDescription must be a string under 500 characters`

## Backward Compatibility

- All handicap fields are **optional**
- Existing fair-play matches require no changes
- When handicap fields are omitted, matches default to fair-play (`handicapType: 'none'`)
- The `strict: false` MongoDB schema option allows flexible document evolution

## Testing

Comprehensive test suite included in `tests/handicap.test.ts` covering:

- Fair-play match validation (no handicap)
- Odds handicap configuration with various values
- Material handicap configuration
- Alternating handicap support
- Case-insensitive field normalization
- Complete validation error scenarios
- Edge cases (zero value, max description length, etc.)

Run tests with:
```bash
npm test -- tests/handicap.test.ts
```

## Future Enhancements

Potential extensions for this feature:

1. **Result Impact Calculation**: Automatically adjust winnings based on handicap configuration
2. **Historical Analysis**: Track odds and material handicap match outcomes
3. **Handicap Ratings**: Develop player ratings for playing with/without handicaps
4. **Smart Matching**: Suggest handicap configurations based on player ratings
5. **Handicap Verification**: Verify handicap was properly applied in chess.com/Lichess games
6. **Tournament Support**: Organize handicap-focused tournaments with prize pools

## Implementation Summary

**Files Modified:**
- `src/models/Match.ts` - Added handicap fields to MatchRecord interface and schema
- `src/services/validation.ts` - Enhanced validation logic with comprehensive handicap checks
- `src/routes/matches.ts` - Updated match creation to store handicap configuration

**Files Added:**
- `tests/handicap.test.ts` - 16 comprehensive test cases

**Breaking Changes:** None - Feature is fully backward compatible

**Test Results:** ✅ 16/16 tests passing
