-- 200,000 distinct groups hashed under the default work_mem: the aggregate writes partitions to disk.
SELECT md5(id::text) AS key, count(*) AS n, sum(total) AS total FROM orders GROUP BY md5(id::text);
