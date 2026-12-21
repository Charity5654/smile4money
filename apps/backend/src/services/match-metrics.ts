export interface MatchMetricsSnapshot {
  total: number;
  successful: number;
  failed: number;
  successRate: number;
  errorRate: number;
}

export interface MatchMetrics {
  recordSuccess(matchId?: number): void;
  recordFailure(matchId?: number): void;
  snapshot(): MatchMetricsSnapshot;
  render(): string;
  reset(): void;
}

export function createMatchMetrics(): MatchMetrics {
  let total = 0;
  let successful = 0;
  let failed = 0;
  const recordedMatches = new Set<number>();

  return {
    recordSuccess(matchId) {
      if (matchId !== undefined) {
        if (recordedMatches.has(matchId)) return;
        recordedMatches.add(matchId);
      }
      total += 1;
      successful += 1;
    },
    recordFailure(matchId) {
      if (matchId !== undefined) {
        if (recordedMatches.has(matchId)) return;
        recordedMatches.add(matchId);
      }
      total += 1;
      failed += 1;
    },
    snapshot() {
      return {
        total,
        successful,
        failed,
        successRate: total === 0 ? 0 : successful / total,
        errorRate: total === 0 ? 0 : failed / total,
      };
    },
    render() {
      const snapshot = this.snapshot();
      return [
        "# HELP match_completions_total Total number of terminal match completions.",
        "# TYPE match_completions_total counter",
        `match_completions_total{status="success"} ${snapshot.successful}`,
        `match_completions_total{status="failure"} ${snapshot.failed}`,
        "# HELP match_success_rate Fraction of terminal match completions that succeeded.",
        "# TYPE match_success_rate gauge",
        `match_success_rate ${snapshot.successRate}`,
        "# HELP match_error_rate Fraction of terminal match completions that failed or were cancelled.",
        "# TYPE match_error_rate gauge",
        `match_error_rate ${snapshot.errorRate}`,
        "",
      ].join("\n");
    },
    reset() {
      total = 0;
      successful = 0;
      failed = 0;
      recordedMatches.clear();
    },
  };
}

export const matchMetrics = createMatchMetrics();
