type Labels = Record<string, string | number | boolean | undefined>;
export declare class MetricsCollector {
    private readonly counters;
    private readonly gauges;
    private readonly histograms;
    increment(name: string, labels?: Labels, value?: number): void;
    setGauge(name: string, value: number, labels?: Labels): void;
    observe(name: string, value: number, labels?: Labels): void;
    time<T>(name: string, labels: Labels, operation: () => Promise<T>): Promise<T>;
    toPrometheus(): string;
    reset(): void;
    private snapshotHistogram;
    private buildKey;
}
export declare const metrics: MetricsCollector;
export {};
//# sourceMappingURL=metrics.d.ts.map