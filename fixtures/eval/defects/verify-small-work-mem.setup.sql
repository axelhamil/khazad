-- One process on both sides: each parallel worker has a work_mem of its own, so losing them alone makes a sort spill more.
SET LOCAL work_mem = '64kB';
SET LOCAL max_parallel_workers_per_gather = 0;
