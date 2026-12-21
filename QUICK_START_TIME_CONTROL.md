# Quick Start: Time Control Filtering

## What Changed?

Games are now differentiated by time control (bullet, blitz, rapid, classical), preventing unfair matchups in aggregated rankings.

## Key Features

✓ Create matches with explicit time control  
✓ Query/filter matches by time control  
✓ Export matches filtered by time control  
✓ Infrastructure for separate leaderboards  
✓ Fully backward compatible  

## Examples

### Create a Match (with time control)
```bash
curl -X POST http://localhost:8000/matches \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "player2": "opponent_name",
    "stakeAmount": 100,
    "token": "USDC",
    "gameId": "abc123xyz",
    "platform": "lichess",
    "timeControl": "blitz"
  }'
```

### Query Matches by Time Control
```bash
# Single time control
curl "http://localhost:8000/matches?timeControl=blitz" \
  -H "Authorization: Bearer YOUR_TOKEN"

# Multiple time controls
curl "http://localhost:8000/matches?timeControl=blitz,rapid" \
  -H "Authorization: Bearer YOUR_TOKEN"

# Alternative parameter names
curl "http://localhost:8000/matches?speed=classical" \
  -H "Authorization: Bearer YOUR_TOKEN"
```

### Export by Time Control
```bash
# CSV export
curl "http://localhost:8000/matches/export.csv?timeControl=bullet" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -o bullet-matches.csv

# JSON export
curl "http://localhost:8000/matches/export?timeControl=rapid,classical" \
  -H "Authorization: Bearer YOUR_TOKEN" > matches.json
```

## Supported Time Controls

| Time Control | Description | Initial Time |
|---|---|---|
| **bullet** | Very fast | ≤ 3 minutes |
| **blitz** | Fast | 3 < T ≤ 8 minutes |
| **rapid** | Medium | 8 < T ≤ 25 minutes |
| **classical** | Slow | > 25 minutes |

## For Frontend Developers

### Separate Leaderboards Pattern

```typescript
// Fetch leaderboard for specific time control
async function getLeaderboard(timeControl: 'bullet' | 'blitz' | 'rapid' | 'classical') {
  const response = await fetch(`/leaderboards?timeControl=${timeControl}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  return response.json();
}

// Usage
const blitzLeaders = await getLeaderboard('blitz');
const classicalLeaders = await getLeaderboard('classical');
```

### Filter Match List

```typescript
// In React component
const [matches, setMatches] = useState([]);
const [selectedTimeControl, setSelectedTimeControl] = useState<string>('');

useEffect(() => {
  const params = new URLSearchParams();
  if (selectedTimeControl) {
    params.append('timeControl', selectedTimeControl);
  }
  
  fetch(`/matches?${params}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  })
    .then(r => r.json())
    .then(setMatches);
}, [selectedTimeControl]);

return (
  <div>
    <select value={selectedTimeControl} onChange={e => setSelectedTimeControl(e.target.value)}>
      <option value="">All Time Controls</option>
      <option value="bullet">Bullet</option>
      <option value="blitz">Blitz</option>
      <option value="rapid">Rapid</option>
      <option value="classical">Classical</option>
    </select>
    
    <MatchList matches={matches} />
  </div>
);
```

## For Backend Developers

### Extract Time Control from Game Data

```typescript
import { extractTimeControl } from './services/time-control-extractor';

// When fetching game data
const gameData = await fetchLichessResult(gameId);
const { timeControl, error } = extractTimeControl('lichess', gameData);

if (timeControl) {
  await Match.updateOne({ gameId }, { timeControl });
}
```

### Leaderboard Aggregation

```typescript
// Get top players for a specific time control
const leaderboard = await Match.aggregate([
  { $match: { timeControl: 'blitz', state: 'Completed', winner: { $exists: true } } },
  { $group: {
      _id: '$winner',
      wins: { $sum: 1 },
      totalStake: { $sum: '$stakeAmount' }
  } },
  { $sort: { wins: -1 } },
  { $limit: 100 }
]);
```

### Add Time Control to Search

```typescript
// In your Elasticsearch/search implementation
const searchQuery = {
  query: {
    bool: {
      must: [
        { match: { player1: 'username' } }
      ],
      filter: [
        { term: { timeControl: 'blitz' } }
      ]
    }
  }
};
```

## Testing

### Run Time Control Tests
```bash
npm test -- time-control-extractor.test.ts
npm test -- validation-time-control.test.ts
```

### Manual Testing

```bash
# 1. Create match with time control
export TOKEN="your_bearer_token"

curl -X POST http://localhost:8000/matches \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "player2": "opponent",
    "stakeAmount": 100,
    "token": "USDC",
    "gameId": "'$(date +%s)'",
    "platform": "lichess",
    "timeControl": "blitz"
  }'

# 2. Query by time control
curl "http://localhost:8000/matches?timeControl=blitz" \
  -H "Authorization: Bearer $TOKEN"

# 3. Verify timeControl in response
# Should see "timeControl": "blitz" in each match object
```

## Troubleshooting

**Q: Old matches don't have timeControl?**  
A: Run the migration script from `docs/time-control-filtering.md` to backfill.

**Q: How do I query multiple time controls?**  
A: Use comma-separated list: `?timeControl=bullet,blitz,rapid`

**Q: Can I still create matches without timeControl?**  
A: Yes, it's optional. The field will be `undefined` for unspecified matches.

**Q: How do I implement separate leaderboards?**  
A: See examples above, or refer to `docs/time-control-filtering.md` for full leaderboard implementation guide.

## Related Files

- **API Docs**: `docs/time-control-filtering.md`
- **Implementation**: `IMPLEMENTATION_SUMMARY.md`
- **Model**: `apps/backend/src/models/Match.ts`
- **Validation**: `apps/backend/src/services/validation.ts`
- **Extraction**: `apps/backend/src/services/time-control-extractor.ts`
- **Tests**: `apps/backend/tests/*time-control*.test.ts`

## Support

For detailed information, see:
1. `docs/time-control-filtering.md` - Full API reference
2. `IMPLEMENTATION_SUMMARY.md` - Technical details
3. Test files for code examples
