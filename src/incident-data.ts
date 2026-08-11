// A small fixture of alerts and the state of the world behind them. Everything
// the agent "discovers" comes from here, so a run is reproducible: the only
// non-determinism in the system is the model itself.

export type Alert = {
  id: string;
  service: string;
  summary: string;
  firingFor: string;
};

export const ALERTS: Record<string, Alert> = {
  'checkout-latency': {
    id: 'checkout-latency',
    service: 'checkout',
    summary: 'p99 latency on POST /checkout is 14.2s (threshold 2s)',
    firingFor: '6m',
  },
  'disk-warn': {
    id: 'disk-warn',
    service: 'log-shipper',
    summary: 'disk usage on log-shipper-3 is 81% (threshold 80%)',
    firingFor: '40m',
  },
  'cert-expiry': {
    id: 'cert-expiry',
    service: 'edge',
    summary: 'TLS certificate for api.example.com expires in 19 days',
    firingFor: '2h',
  },
};

export const DEPLOYS: Record<string, { sha: string; minutesAgo: number; author: string }[]> = {
  checkout: [{ sha: '4f21ab9', minutesAgo: 8, author: 'dana' }],
  'log-shipper': [{ sha: 'c0ffee1', minutesAgo: 2880, author: 'sam' }],
  edge: [],
};

export const ERROR_RATES: Record<string, { current: number; baseline: number }> = {
  checkout: { current: 12.4, baseline: 0.3 },
  'log-shipper': { current: 0.1, baseline: 0.1 },
  edge: { current: 0.2, baseline: 0.2 },
};
