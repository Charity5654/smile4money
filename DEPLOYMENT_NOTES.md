# Deployment Notes: Time Control Filtering

## Pre-Deployment Checklist

- [ ] Review `IMPLEMENTATION_SUMMARY.md` for overview of changes
- [ ] Review `docs/time-control-filtering.md` for API changes
- [ ] Run all tests: `npm test`
- [ ] Verify type checking: `npm run typecheck`
- [ ] Review database schema changes
- [ ] Plan backup strategy for production database
- [ ] Notify frontend team of new API parameters

## Database Migrations

### 1. Schema Update (Required)

The MongoDB schema is updated automatically on application startup through Mongoose. The `timeControl` field is added to new documents and is optional on existing documents.

**Manual update (if needed)**:
```javascript
// MongoDB shell
db.matches.collection.updateMany(
  {},
  { $unset: { timeControl: 1 } }  // Remove if exists
);

// Field will be recreated on next write, or add via script below
```

### 2. Add Index (Recommended)

For optimal query performance, add an index on `timeControl`:

```javascript
// MongoDB shell
db.matches.createIndex({ timeControl: 1 });

// Compound indexes for profile-specific queries
db.matches.createIndex({ player1: 1, timeControl: 1 });
db.matches.createIndex({ player2: 1, timeControl: 1 });
```

**Expected index size**: ~100KB per million documents

### 3. Data Migration (Optional but Recommended)

Existing matches without `timeControl` can be populated retroactively. Two approaches:

#### Option A: Lazy Loading (Low Risk)
Time control is extracted the first time each match is verified. No upfront data import needed.

**Timeline**: Automatic as matches are verified  
**Risk**: Low - read-only operation  
**Performance**: Minimal impact

#### Option B: Bulk Backfill (Faster for Leaderboards)
Pre-populate existing matches with time control from API.

**Script**: See below or in `docs/time-control-filtering.md`  
**Timeline**: Runs in background, can be interrupted safely  
**Risk**: Medium - requires API access, rate limited

### Backfill Script

```bash
# File: scripts/backfill-time-control.sh
# Usage: npm run backfill-time-control

#!/bin/bash

# This script updates existing matches with their time control
# by fetching data from Lichess and Chess.com APIs

echo "Starting time control backfill..."
node --loader ts-node/esm scripts/backfill-time-control.ts

# Or run with rate limiting
RATE_LIMIT=1000 npm run backfill-time-control

echo "Backfill complete. Run queries like:"
echo "  db.matches.find({ timeControl: 'blitz' }).count()"
```

**Add to package.json**:
```json
{
  "scripts": {
    "backfill-time-control": "node --loader ts-node/esm apps/backend/scripts/backfill-time-control.ts"
  }
}
```

## Deployment Procedure

### 1. Pre-Deployment
```bash
# Run all tests
npm test

# Type check
npm run typecheck

# Verify no conflicts in production files
git status
```

### 2. Database Backup
```bash
# MongoDB backup before deploying
mongodump --uri="mongodb://..." --out=backup-$(date +%Y%m%d-%H%M%S)

# Or use cloud provider backup
# AWS: Create RDS snapshot
# Atlas: Automatic backups are enabled
```

### 3. Deploy Application
```bash
# Build
npm run build

# Deploy (your CI/CD process)
# - New app version includes schema changes
# - `timeControl` field added to Mongoose schema
```

### 4. Post-Deployment

#### Immediate (First Hour)
```bash
# Verify schema updated
# Check one match from MongoDB:
db.matches.findOne()
# Should have new indexes

# Monitor error logs for any schema-related errors
tail -f logs/app.log | grep -i "time\|schema\|index"
```

#### Optional: Run Backfill
```bash
# If you want to populate existing matches immediately
npm run backfill-time-control

# Monitor progress
watch "db.matches.find({ timeControl: { \$exists: true } }).count()"
```

#### Verify
```bash
# Count matches with timeControl set
db.matches.find({ timeControl: { $exists: true } }).count()

# View time control distribution
db.matches.aggregate([
  { $match: { timeControl: { $exists: true } } },
  { $group: { _id: '$timeControl', count: { $sum: 1 } } },
  { $sort: { count: -1 } }
])

# Example output:
# { _id: 'blitz', count: 1250 }
# { _id: 'rapid', count: 450 }
# { _id: 'bullet', count: 300 }
# { _id: 'classical', count: 100 }
```

## Rollback Procedure

If issues occur, rollback is safe due to backward compatibility:

```bash
# 1. Revert application to previous version
git checkout PREVIOUS_COMMIT
npm run build
# Deploy

# 2. No database changes needed
# - `timeControl` field can remain unused
# - API simply ignores the field
# - Queries without timeControl filter still work

# 3. If you want to clean up during rollback:
db.matches.collection.updateMany(
  {},
  { $unset: { timeControl: 1 } }
);
```

## Monitoring

### Key Metrics to Watch

1. **Query Performance**
```javascript
// Before optimization
db.matches.find({ player1: 'username' }).explain()
// executionStages.nScanned should be high

// After index creation
db.matches.find({ player1: 'username', timeControl: 'blitz' }).explain()
// executionStages.nScanned should be low (< 100)
```

2. **API Response Times**
```bash
# Monitor request times for /matches endpoint
# Should remain stable or improve after index

# Log queries > 1000ms:
grep "matches.*ms=1[0-9]{3}" logs/api.log
```

3. **Database Size**
```javascript
// Check database size before/after
db.stats()

// Approximate new space per document: ~10 bytes (string + overhead)
```

## API Changes Summary

### Query Parameters
- **New**: `timeControl`, `time_control`, `speed` (all equivalent)
- **Example**: `GET /matches?timeControl=blitz`
- **Backward Compatible**: Yes - queries without this parameter work unchanged

### Response Format
- **New Field**: `timeControl` in match objects
- **Example**: `{ "gameId": "...", "timeControl": "blitz", ... }`
- **Backward Compatible**: Yes - existing code ignores new field

### Input Validation
- **New Field**: `timeControl` (optional in POST body)
- **Valid Values**: `bullet`, `blitz`, `rapid`, `classical`
- **Backward Compatible**: Yes - field is optional

## Testing Checklist

After deployment, verify:

```bash
# 1. API accepts timeControl parameter
curl "http://api.example.com/matches?timeControl=blitz"

# 2. API accepts new field in POST
curl -X POST http://api.example.com/matches \
  -H "Content-Type: application/json" \
  -d '{ ..., "timeControl": "rapid" }'

# 3. Leaderboards can filter by timeControl
curl "http://api.example.com/leaderboards?timeControl=classical"

# 4. CSV export includes timeControl column
curl "http://api.example.com/matches/export.csv" | head -1
# Should include: timeControl column

# 5. Database indexes are present
# In MongoDB shell:
db.matches.getIndexes() | grep timeControl
```

## Performance Expectations

### Query Performance
- Without index: O(n) full scan
- With index: O(log n) balanced tree search
- Expected improvement: 100-1000x faster on large datasets

### Storage
- Per document: ~10 bytes (string field)
- Per million documents: ~10MB
- Index size: ~100KB per million documents

### API Response
- Minimal change: <5ms added overhead
- With proper index: 10-50ms improvement on average

## Troubleshooting

### Issue: Queries still slow

**Cause**: Index not created  
**Solution**:
```javascript
db.matches.createIndex({ timeControl: 1 });
```

### Issue: timeControl field appears null in responses

**Cause**: Normal for existing data - field is optional  
**Solution**: Run backfill script to populate, or leave as-is

### Issue: Validation errors on timeControl

**Cause**: User sending invalid value  
**Solution**: Document valid values (`bullet`, `blitz`, `rapid`, `classical`) in API docs

### Issue: Old code breaks on new field

**Cause**: Unlikely - field is added to response but ignored by old code  
**Solution**: Any code filtering/selecting fields should use spread operator or allowlist pattern

## Rollforward Plan

If you need to re-apply after a rollback:

```bash
# Same as initial deployment
# 1. Verify tests pass
npm test

# 2. Deploy new version
# 3. Create indexes
db.matches.createIndex({ timeControl: 1 });

# 4. Optional: backfill data
npm run backfill-time-control

# 5. Verify
db.matches.aggregate([...])
```

## Support & Questions

For deployment questions:
1. Review this document
2. Check `IMPLEMENTATION_SUMMARY.md` for technical details
3. See `docs/time-control-filtering.md` for API reference
4. Check test files for code examples

## Success Criteria

After deployment, verify:
- ✅ All tests passing
- ✅ No error logs related to timeControl/schema
- ✅ `/matches?timeControl=blitz` returns matches with that time control
- ✅ Database contains expected distribution of timeControl values
- ✅ Query performance meets or exceeds pre-deployment baseline
- ✅ Existing queries without timeControl filter still work
- ✅ CSV exports include new timeControl column

## Estimated Timeline

- **Pre-deployment**: 15-30 minutes (testing, backup)
- **Deployment**: 5-15 minutes (depends on your CI/CD)
- **Post-deployment verification**: 15-30 minutes
- **Optional backfill**: 30-120 minutes (depends on dataset size)

**Total**: 1-3 hours for full rollout including backfill

## Questions?

Refer to:
- `QUICK_START_TIME_CONTROL.md` - For quick examples
- `docs/time-control-filtering.md` - For detailed API reference
- `IMPLEMENTATION_SUMMARY.md` - For technical implementation details
