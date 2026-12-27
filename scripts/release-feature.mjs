#!/usr/bin/env node
import { runReleaseCli } from "./release-feature/cli.mjs";

process.exitCode = await runReleaseCli();
