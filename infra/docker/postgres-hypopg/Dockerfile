# PostgreSQL 18 with HypoPG (hypothetical indexes), from the PGDG apt repository the official image already trusts.
FROM postgres:18

RUN apt-get update \
	&& apt-get install -y --no-install-recommends postgresql-18-hypopg \
	&& rm -rf /var/lib/apt/lists/*
