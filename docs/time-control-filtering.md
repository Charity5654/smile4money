# Time Control Filtering and Leaderboard Segregation

## Overview

The platform now differentiates between game time controls, allowing players to view matches and rankings filtered by specific time control categories. This prevents unfair matchups where blitz players compete with classical players in aggregated rankings.

## Supported Time Controls

Games are categorized into four time control classes:

- **Bullet**: Games with initial time ≤ 3 minutes
- **Blitz**: Games with initial time 3 < minutes ≤ 8
- **Rapid**: Games with initial time 8 < minutes ≤ 25
- **Classical**: Games with initial time > 25 minutes

## Implementation Details

### Database Schema

The `Match` model now includes a `timeControl` field:

```typescript
interface MatchRecord {
  // ... existing fields
  timeControl?: 'bullet' | 'blitz' | 'rapid' | 'classical';
}
```

The `timeControl` field is indexed for efficient filtering queries.

### Match Creation

When creating a match, you can optionally specify the time control. If not provided, it can be fetched from the game data during validation:

```json
POST /matches
{
  "player2": "opponent_name",
  "stakeAmount": 100,
  "token": "USDC",
  "gameId": "abc123",
  "platform": "lichess",
  "timeControl": "blitz"
}
```

### Query Filtering

Matches can be filtered by time control using the following query parameters:

```
GET /matches?timeControl=blitz
GET /matches?timeControl=blitz,rapid
GET /matches?speed=blitz
GET /matches?time_control=classical
```

Multiple time controls can be specified separated by commas.

### CSV Export

The `timeControl` field is now included in CSV exports:

```
GET /matches/export.csv?timeControl=blitz
```

## API Usage Examples

### Get all Blitz matches

```bash
curl "https://api.example.com/matches?timeControl=blitz" \
  -H "Authorization: Bearer <token>"
```

### Get Rapid and Classical matches combined

```bash
curl "https://api.example.com/matches?timeControl=rapid,classical" \
  -H "Authorization: Bearer <token>"
```

### Export Bullet games to CSV

```bash
curl "https://api.example.com/matches/export.csv?timeControl=bullet" \
  -H "Authorization: Bearer <token>" \
  -o bullet-matches.csv
```

### Create a match with explicit time control

```bash
curl -X POST "https://api.example.com/matches" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "player2": "opponent",
    "stakeAmount": 500,
    "token": "USDC",
    "gameId": "xyz789",
    "platform": "chess.com",
    "timeControl": "rapid"
  }'
```

## Leaderboard Implementation

To implement separate leaderboards for each time control, follow this pattern:

### Backend Aggregation Endpoint

```typescript
// GET /leaderboards?timeControl=blitz

async function getLeaderboard(req: Request, res: Response): Promise<void> {
  const { timeControl } = req.query;
  
  const filter: Record<string, unknown> = {
    state: 'Completed',
    result: { $ne: null }
  };
  
  if (timeControl) {
    filter.timeControl = timeControl;
  }

  const matches = await Match.find(filter);
  
  // Aggregate by player
  const stats = new Map<string, PlayerStats>();
  
  for (const match of matches) {
    const winner = match.winner;
    const loser = match.winner === match.player1 ? match.player2 : match.player1;
    
    updatePlayerStats(stats, winner, 'win', match.stakeAmount);
    updatePlayerStats(stats, loser, 'loss', match.stakeAmount);
  }
  
  // Sort by rating/wins and return
  const leaderboard = Array.from(stats.values())
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 100);
    
  res.json(leaderboard);
}
```

### Frontend Implementation

```typescript
// Separate leaderboard pages or tabs

export async function getBlitzLeaderboard(): Promise<PlayerStats[]> {
  const response = await fetch('/leaderboards?timeControl=blitz');
  return response.json();
}

export async function getRapidLeaderboard(): Promise<PlayerStats[]> {
  const response = await fetch('/leaderboards?timeControl=rapid');
  return response.json();
}

export async function getClassicalLeaderboard(): Promise<PlayerStats[]> {
  const response = await fetch('/leaderboards?timeControl=classical');
  return response.json();
}
```

## Migration Guide

### For Existing Matches

Existing matches created before this feature may not have a `timeControl` value. These can be populated retroactively by:

1. **Manual update script**: Fetch game data from the API and extract time control
2. **Lazy loading**: Extract time control when the match is first accessed for verification
3. **Batch processing**: Periodically update unset `timeControl` fields

Example migration script:

```typescript
// scripts/backfill-time-control.ts

import { Match } from '../src/models/Match';
import { fetchLichessResult } from '../src/fetchers/lichess';
import { fetchChessDotComResult } from '../src/fetchers/chessdotcom';
import { extractTimeControl } from '../src/services/time-control-extractor';

export async function backfillTimeControl(): Promise<void> {
  const matches = await Match.find({ timeControl: { $exists: false } });
  
  for (const match of matches) {
    if (!match.gameId || !match.platform) continue;
    
    try {
      let gameData;
      if (match.platform === 'lichess') {
        const result = await fetchLichessResult(match.gameId);
        gameData = result.evidence; // Contains original game data
      } else if (match.platform === 'chessdotcom') {
        const result = await fetchChessDotComResult(match.player1!, match.gameId);
        gameData = result.evidence;
      }
      
      if (gameData) {
        const { timeControl } = extractTimeControl(match.platform as any, gameData);
        if (timeControl) {
          await Match.updateOne(
            { _id: match._id },
            { timeControl }
          );
          console.log(`Updated ${match.gameId} -> ${timeControl}`);
        }
      }
    } catch (error) {
      console.error(`Failed to backfill ${match.gameId}:`, error);
    }
  }
}
```

## Performance Considerations

1. **Indexed queries**: The `timeControl` field is indexed for O(1) lookup on filter queries
2. **Aggregation pipelines**: For leaderboard calculations, use MongoDB aggregation pipelines:

```typescript
const leaderboard = await Match.aggregate([
  { $match: { timeControl: 'blitz', state: 'Completed' } },
  { $group: {
      _id: '$winner',
      wins: { $sum: 1 },
      totalStake: { $sum: '$stakeAmount' }
  } },
  { $sort: { wins: -1 } }
]);
```

3. **Caching**: Consider caching leaderboards by time control with a reasonable TTL

## Related Issues

- **Issue**: Platform does not differentiate between game time controls
- **Impact**: Blitz players may face classical players in unfair matchups
- **Solution**: Add time control filtering and implement separate leaderboards
