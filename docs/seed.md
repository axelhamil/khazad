# Realistic seed from pg_stats

A tiny local database gives plans that production never shows. `khazad seed` builds data with the shape of a statistics snapshot: row counts, null fractions, distinct counts, skew (most common value shares), physical order (correlation) and foreign keys.

```sh
khazad stats --snapshot --out stats.json            # on the database whose statistics you want to copy
khazad seed --from-stats stats.json --scale 1 --seed 42 --out seed.sql
khazad explain --file q.sql --setup seed.sql        # the data exists only inside the rolled-back run
```

- The snapshot holds numbers, never rows. Most common values are row content and may be personal data, so `--with-mcv` is opt-in; without it the heavy hitters get synthetic values with the real frequencies. A snapshot taken on production can be copied to a laptop as numbers only (take it from a replica or a restored copy: khazad itself only connects to local databases).
- `seed` prints SQL, one `INSERT ... SELECT generate_series` per table, parents before children, and commits nothing. Tables must exist (migrations). `--from-stats current` reads the connected database instead of a file.
- Same seed, same snapshot, same scale: the same script and the same rows (`SEED_GENERATOR_VERSION` in the script header changes when the generator does). Tables that were never analyzed are skipped, unsupported column types keep their default, sequences are not advanced.
- Defaults live in the config: `seed: { source, scale, seed }`.
- Tests and bench assert on tolerance bands (distinct count, null fraction, most common value shares), never exact `pg_stats`: `ANALYZE` samples randomly above 30,000 rows.
