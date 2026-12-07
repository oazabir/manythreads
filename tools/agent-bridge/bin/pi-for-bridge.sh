#!/bin/sh
# What pi-acp starts as `pi` for a bridge run (PI_ACP_PI_COMMAND, P47-05). The bridge sets MT_PI_TOOLS (the tools the bot's grants allow, `--tools` is an allowlist) and MT_PI_EXTENSION (the file
# that gives pi the run's platform tools); everything else pi would load from the machine (skills, prompt templates, AGENTS.md and CLAUDE.md) is switched off, so what the operator keeps for their own work never reaches a bot.
exec "${MT_PI_BIN:-pi}" --no-skills --no-prompt-templates --no-context-files --extension "$MT_PI_EXTENSION" --tools "$MT_PI_TOOLS" "$@"
