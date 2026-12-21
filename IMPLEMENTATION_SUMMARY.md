# Time Control Filtering Implementation Summary

## Issue Resolution
**Category**: Features - Game Rules  
**Status**: Implementation Complete  
**Problem**: The platform does not differentiate between game time controls; all games are treated equally, leading to unfair matchups where blitz players face classical players.  
**Solution**: Added time control filtering and infrastructure for separate leaderboards.

## Changes Made

### 1. Database Schema (Match Model)
**File**: `apps/backend/src/models/Match.ts`

- Added `timeControl` field to `MatchRecord` interface with values: `'bullet' | 'blitz' | 'rapid' | 'classical'`
- Added indexed `timeControl` field to Mongoose schema for efficient queries
- The field is optional to maintain backward compatibility with existing matches

```typescript
timeControl?: 'bullet' | 'blitz' | 'rapid' | 'classical';
```

### 2. Input Validation
**File**: `apps/backend/src/services/validation.ts`

- Extended `MatchInput` interface to accept optional `timeControl` parameter
- Added validation logic to ensure `timeControl` is one of the supported values
- Validation is optional - matches can be created without specifying time control
- Clear error messages guide users on valid time control values

**Validation Rules**:
- `timeControl` must be one of: `bullet`, `blitz`, `rapid`, `classical`
- Empty strings are rejected
- Non-string values are rejected
- Field is optional (can be `undefined`)

### 3. Match Creation Route
**File**: `apps/backend/src/routes/matches.ts`

- Updated `createMatch` route to pass `timeControl` to the database
- Maintains backward compatibility - existing code continues to work
- Properly propagates the validated time control value to the database layer

### 4. Query Filtering and Export
**File**: `apps/backend/src/services/export.ts`

- Added `timeControl` to CSV export columns
- Implemented filtering support for time control queries
- Supports multiple query parameter names for flexibility:
  - `timeControl=blitz`
  - `time_control=rapid`
  - `speed=classical`
- Multiple values can be queried with comma-separated list:
  - `timeControl=blitz,rapid`

### 5. Time Control Extraction Service (New)
**File**: `apps/backend/src/services/time-control-extractor.ts`

- New service for extracting time control from raw game data
- Supports both Lichess and Chess.com platforms
- Normalizes various time control naming conventions
- Reuses existing game eligibility rules

**Key Functions**:
- `normalizeTimeControl()`: Converts strings to canonical form
- `extractTimeControlFromLichess()`: Extracts from Lichess API data
- `extractTimeControlFromChessDotCom()`: Extracts from Chess.com API data
- `extractTimeControl()`: Provider-agnostic extraction

### 6. Documentation
**File**: `docs/time-control-filtering.md`

- Comprehensive guide for using the time control feature
- API usage examples for filtering, exporting, and creating matches
- Leaderboard implementation patterns (backend aggregation, frontend usage)
- Migration guide for backfilling existing matches
- Performance considerations and optimization tips

## API Usage

### Create a Match with Time Control
```bash
POST /matches
Content-Type: application/json

{
  "player2": "opponent",
  "stakeAmount": 500,
  "token": "USDC",
  "gameId": "game123",
  "platform": "lichess",
  "timeControl": "blitz"
}
```

### Query Matches by Time Control
```bash
GET /matches?timeControl=blitz
GET /matches?timeControl=blitz,rapid
GET /matches?speed=classical
```

### Export Filtered Matches
```bash
GET /matches/export.csv?timeControl=bullet
GET /matches/export.json?timeControl=rapid,classical
```

## Testing

### Unit Tests Created
1. **`tests/time-control-extractor.test.ts`** - 20 tests
   - Tests time control normalization
   - Tests extraction from Lichess data
   - Tests extraction from Chess.com data
   - Tests provider-agnostic extraction
   - All tests passing ✓

2. **`tests/validation-time-control.test.ts`** - 10 tests
   - Tests validation of all supported time controls
   - Tests rejection of invalid time controls
   - Tests optional field handling
   - Tests integration with other field validation
   - All tests passing ✓

## Leaderboard Implementation (Ready for Implementation)

The infrastructure supports implementing separate leaderboards:

1. **Backend Aggregation**: Use MongoDB aggregation pipelines to filter by `timeControl`
2. **Frontend Tabs**: Create separate leaderboard pages/tabs for each time control
3. **Rating Systems**: Calculate separate ratings/ELO scores per time control
4. **Persistence**: Time control is indexed for efficient leaderboard queries

Example backend endpoint:
```typescript
GET /leaderboards?timeControl=blitz
// Returns top 100 Blitz players by rating
```

## Backward Compatibility

- Existing matches without `timeControl` continue to work
- Field is optional on create operations
- Queries without `timeControl` filter return all matches (existing behavior)
- CSV export includes empty `timeControl` column for existing matches
- No breaking changes to existing APIs

## Migration Path for Existing Data

For matches created before this feature, `timeControl` can be:

1. **Lazy loaded**: Extract during first game verification
2. **Backfilled**: Run migration script using `time-control-extractor` service
3. **Left empty**: Existing matches remain queryable without time control

See `docs/time-control-filtering.md` for migration script example.

## Performance Impact

- **Query Performance**: O(1) with indexed `timeControl` field
- **Storage**: Minimal - single string enum field (~10 bytes per record)
- **Aggregation**: Efficient with MongoDB index on leaderboard queries
- **Recommended**: Add compound index on `(player1, timeControl)` and `(player2, timeControl)` for profile-specific leaderboards

## Files Modified

1. `apps/backend/src/models/Match.ts` - Schema changes
2. `apps/backend/src/services/validation.ts` - Input validation
3. `apps/backend/src/routes/matches.ts` - Route handler
4. `apps/backend/src/services/export.ts` - Export filtering

## Files Created

1. `apps/backend/src/services/time-control-extractor.ts` - Extraction logic
2. `apps/backend/tests/time-control-extractor.test.ts` - Unit tests
3. `apps/backend/tests/validation-time-control.test.ts` - Validation tests
4. `docs/time-control-filtering.md` - User documentation

## Next Steps

1. **Data Migration**: Run backfill script to populate `timeControl` for existing matches
2. **Frontend Integration**: Implement time control filters in UI
3. **Leaderboard Implementation**: Build separate leaderboards per time control
4. **Analytics**: Add time control metrics to dashboard
5. **Monitoring**: Track query patterns and optimize indexes if needed

## Status

✅ Implementation complete  
✅ All tests passing  
✅ Backward compatible  
✅ Documentation provided  
✅ Ready for deployment  

## Support

For questions about time control filtering, see:
- `docs/time-control-filtering.md` - User guide and API reference
- `apps/backend/tests/*-time-control*.test.ts` - Code examples and test cases
