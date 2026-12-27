#!/usr/bin/env node
import { runSetupMaintainerCli } from "./release-feature/setup-maintainer.mjs";

process.exitCode = await runSetupMaintainerCli();
