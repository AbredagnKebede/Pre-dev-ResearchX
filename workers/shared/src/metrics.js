"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.metrics = exports.MetricsCollector = void 0;
const MAX_HISTOGRAM_SAMPLES = 1_000;
function sanitizeMetricName(name) {
    return name.replace(/[^a-zA-Z0-9_:]/g, '_');
}
function escapeLabelValue(value) {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
class MetricsCollector {
    counters = new Map();
    gauges = new Map();
    histograms = new Map();
    increment(name, labels = {}, value = 1) {
        const key = this.buildKey(name, labels);
        this.counters.set(key, (this.counters.get(key) ?? 0) + value);
    }
    setGauge(name, value, labels = {}) {
        this.gauges.set(this.buildKey(name, labels), value);
    }
    observe(name, value, labels = {}) {
        const key = this.buildKey(name, labels);
        const values = this.histograms.get(key) ?? [];
        values.push(value);
        if (values.length > MAX_HISTOGRAM_SAMPLES) {
            values.shift();
        }
        this.histograms.set(key, values);
    }
    time(name, labels, operation) {
        const startedAt = Date.now();
        return operation().finally(() => {
            this.observe(name, (Date.now() - startedAt) / 1000, labels);
        });
    }
    toPrometheus() {
        const lines = [];
        for (const [key, value] of this.counters) {
            lines.push(`${key} ${value}`);
        }
        for (const [key, value] of this.gauges) {
            lines.push(`${key} ${value}`);
        }
        for (const [key, values] of this.histograms) {
            const snapshot = this.snapshotHistogram(values);
            if (!snapshot)
                continue;
            lines.push(`${key}_p50 ${snapshot.p50}`);
            lines.push(`${key}_p95 ${snapshot.p95}`);
            lines.push(`${key}_p99 ${snapshot.p99}`);
            lines.push(`${key}_count ${snapshot.count}`);
        }
        return `${lines.join('\n')}${lines.length > 0 ? '\n' : ''}`;
    }
    reset() {
        this.counters.clear();
        this.gauges.clear();
        this.histograms.clear();
    }
    snapshotHistogram(values) {
        if (values.length === 0) {
            return null;
        }
        const sorted = [...values].sort((a, b) => a - b);
        const percentile = (ratio) => {
            const index = Math.min(Math.floor(sorted.length * ratio), sorted.length - 1);
            return sorted[index] ?? 0;
        };
        return {
            p50: percentile(0.5),
            p95: percentile(0.95),
            p99: percentile(0.99),
            count: sorted.length,
        };
    }
    buildKey(name, labels) {
        const metricName = sanitizeMetricName(name);
        const entries = Object.entries(labels)
            .filter(([, value]) => value !== undefined)
            .sort(([left], [right]) => left.localeCompare(right));
        if (entries.length === 0) {
            return metricName;
        }
        const labelString = entries
            .map(([key, value]) => `${sanitizeMetricName(key)}="${escapeLabelValue(String(value))}"`)
            .join(',');
        return `${metricName}{${labelString}}`;
    }
}
exports.MetricsCollector = MetricsCollector;
exports.metrics = new MetricsCollector();
//# sourceMappingURL=metrics.js.map