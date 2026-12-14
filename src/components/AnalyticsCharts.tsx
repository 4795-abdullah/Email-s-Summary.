import React, { useMemo, useState } from 'react';
import { EmailRecord, PriorityLevel } from '../types';

interface AnalyticsChartsProps {
  emails: EmailRecord[];
  departments: string[];
}

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({ emails, departments }) => {
  const [daysWindow, setDaysWindow] = useState<7 | 14 | 30>(7);
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PriorityLevel>('ALL');

  const filteredEmails = useMemo(() => {
    const cutoff = Date.now() - daysWindow * 24 * 60 * 60 * 1000;
    return emails.filter((e) => {
      const ts = e.receivedAt ? new Date(e.receivedAt).getTime() : Date.now();
      if (ts < cutoff) return false;
      if (deptFilter !== 'ALL' && (e.assignedDepartment || 'General') !== deptFilter) return false;
      if (priorityFilter !== 'ALL' && e.priority !== priorityFilter) return false;
      return true;
    });
  }, [emails, daysWindow, deptFilter, priorityFilter]);

  const dailySeries = useMemo(() => {
    const map = new Map<string, { label: string; received: number; sent: number; pending: number }>();
    for (let i = daysWindow - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      map.set(key, { label, received: 0, sent: 0, pending: 0 });
    }
    for (const e of filteredEmails) {
      const key = (e.receivedAt || new Date().toISOString()).slice(0, 10);
      const bucket = map.get(key);
      if (!bucket) continue;
      if (e.direction === 'incoming') bucket.received++;
      if (e.direction === 'outgoing' || e.status === 'sent') bucket.sent++;
      if (e.approvalStatus === 'pending' || e.status === 'awaiting_approval') bucket.pending++;
    }
    return Array.from(map.values());
  }, [filteredEmails, daysWindow]);

  const maxDaily = useMemo(
    () => Math.max(1, ...dailySeries.map((d) => Math.max(d.received, d.sent, d.pending))),
    [dailySeries]
  );

  const priorityCounts = useMemo(() => {
    const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (const e of filteredEmails) {
      counts[e.priority] = (counts[e.priority] || 0) + 1;
    }
    return counts;
  }, [filteredEmails]);

  const deptCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of departments) map.set(d, 0);
    for (const e of filteredEmails) {
      const d = e.assignedDepartment || 'General';
      map.set(d, (map.get(d) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [filteredEmails, departments]);

  const maxDept = Math.max(1, ...deptCounts.map(([, c]) => c));

  const responseMetrics = useMemo(() => {
    const responded = filteredEmails.filter((e) => typeof e.responseTimeMinutes === 'number');
    const avgMin =
      responded.length > 0
        ? Math.round(
            responded.reduce((sum, e) => sum + (e.responseTimeMinutes || 0), 0) / responded.length
          )
        : 0;
    const pendingCount = filteredEmails.filter(
      (e) => e.direction === 'incoming' && e.status !== 'sent' && e.status !== 'completed'
    ).length;
    return { avgMin, pendingCount, respondedCount: responded.length };
  }, [filteredEmails]);

  const totalPriority = Math.max(
    1,
    priorityCounts.CRITICAL + priorityCounts.HIGH + priorityCounts.MEDIUM + priorityCounts.LOW
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Daily Email Analytics
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Real metrics derived from synced company mailbox records
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDaysWindow(d)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  daysWindow === d
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
            aria-label="Filter analytics by department"
          >
            <option value="ALL">All Departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | PriorityLevel)}
            className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
            aria-label="Filter analytics by priority"
          >
            <option value="ALL">All Priorities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Daily Received vs Sent vs Pending */}
        <div className="lg:col-span-7 border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between mb-4">
            <span className="text-xs font-semibold text-slate-800">
              Emails Received vs Sent per Day
            </span>
            <div className="flex items-center gap-4 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" /> Received
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" /> Sent
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" /> Pending
              </span>
            </div>
          </div>

          <div className="h-44 flex items-end gap-2 pt-4">
            {dailySeries.map((day) => {
              const recPct = Math.round((day.received / maxDaily) * 100);
              const sentPct = Math.round((day.sent / maxDaily) * 100);
              const pendPct = Math.round((day.pending / maxDaily) * 100);
              return (
                <div
                  key={day.label}
                  className="flex-1 flex flex-col items-center justify-end h-full min-w-0"
                >
                  <div className="w-full flex items-end justify-center gap-1 h-32">
                    <div
                      title={`Received: ${day.received}`}
                      style={{ height: `${Math.max(day.received > 0 ? 10 : 2, recPct)}%` }}
                      className="w-2.5 bg-blue-600 rounded-t-xs transition-all"
                    />
                    <div
                      title={`Sent: ${day.sent}`}
                      style={{ height: `${Math.max(day.sent > 0 ? 10 : 2, sentPct)}%` }}
                      className="w-2.5 bg-emerald-600 rounded-t-xs transition-all"
                    />
                    <div
                      title={`Pending: ${day.pending}`}
                      style={{ height: `${Math.max(day.pending > 0 ? 10 : 2, pendPct)}%` }}
                      className="w-2.5 bg-amber-500 rounded-t-xs transition-all"
                    />
                  </div>
                  <span className="text-[11px] text-slate-500 mt-2 truncate w-full text-center tabular-nums">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Priority Distribution & Response Metrics */}
        <div className="lg:col-span-5 space-y-4">
          <div className="border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-semibold text-slate-800 mb-3">Priority Distribution</div>
            <div className="space-y-2.5">
              {(
                [
                  ['CRITICAL', priorityCounts.CRITICAL, 'bg-red-600', 'text-red-700'],
                  ['HIGH', priorityCounts.HIGH, 'bg-amber-600', 'text-amber-700'],
                  ['MEDIUM', priorityCounts.MEDIUM, 'bg-blue-600', 'text-blue-700'],
                  ['LOW', priorityCounts.LOW, 'bg-slate-400', 'text-slate-600'],
                ] as const
              ).map(([label, count, barColor, textColor]) => {
                const pct = Math.round((count / totalPriority) * 100);
                return (
                  <div key={label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className={`font-medium ${textColor}`}>{label}</span>
                      <span className="font-mono tabular-nums text-slate-700">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${barColor} rounded-full`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Avg Response Time</div>
              <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {responseMetrics.respondedCount > 0 ? `${responseMetrics.avgMin}m` : '—'}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                {responseMetrics.respondedCount} replied
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Pending Queue</div>
              <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {responseMetrics.pendingCount}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Awaiting action</div>
            </div>
          </div>
        </div>
      </div>

      {/* Department-wise Email Volume */}
      <div className="border border-slate-200 rounded-lg p-4">
        <div className="text-xs font-semibold text-slate-800 mb-3">Department Email Volume</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {deptCounts.map(([dept, count]) => (
            <div key={dept} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 truncate">{dept}</span>
                <span className="font-mono tabular-nums text-slate-900 font-semibold">{count}</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-800 rounded-full"
                  style={{ width: `${Math.round((count / maxDept) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
