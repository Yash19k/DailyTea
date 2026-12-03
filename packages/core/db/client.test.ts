import { describe, expect, it } from 'vitest';
import { connectionOptions, resolveDriver } from './client';
import { RDS_CA_BUNDLE } from './rds-ca';

describe('connectionOptions', () => {
  it('verifies RDS hosts against the bundled AWS roots and drops sslmode from the URL', () => {
    const opts = connectionOptions(
      'postgres://u:p@techpulse-db.abc123.ap-south-1.rds.amazonaws.com:5432/techpulse?sslmode=require',
    );
    expect(opts.connectionString).toBe(
      'postgres://u:p@techpulse-db.abc123.ap-south-1.rds.amazonaws.com:5432/techpulse',
    );
    expect(opts.ssl).toEqual({ ca: RDS_CA_BUNDLE, rejectUnauthorized: true });
  });

  it('leaves other URLs alone', () => {
    const neon = 'postgres://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/db?sslmode=require';
    expect(connectionOptions(neon)).toEqual({ connectionString: neon });
    const local = 'postgres://techpulse:techpulse@localhost:5433/techpulse';
    expect(connectionOptions(local)).toEqual({ connectionString: local });
    expect(connectionOptions('not a url')).toEqual({ connectionString: 'not a url' });
  });

  it('bundles the three ap-south-1 root certificates', () => {
    expect(RDS_CA_BUNDLE.match(/-----BEGIN CERTIFICATE-----/g)).toHaveLength(3);
  });
});

describe('resolveDriver', () => {
  it('uses the Neon driver for Neon hosts only', () => {
    expect(resolveDriver('postgres://u:p@ep-x.neon.tech/db', 'auto')).toBe('neon');
    expect(resolveDriver('postgres://u:p@x.rds.amazonaws.com/db', 'auto')).toBe('pg');
    expect(resolveDriver('postgres://u:p@ep-x.neon.tech/db', 'pg')).toBe('pg');
  });
});
