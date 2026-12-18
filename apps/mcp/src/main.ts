#!/usr/bin/env bun
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.ts";

if (import.meta.main) await createServer().connect(new StdioServerTransport());
