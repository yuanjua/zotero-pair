---
description: rules to apply anytime
alwaysApply: true
---

# Agent Rules

- Do NOT spawn sub-agents
- Do NOT sleep when there are tasks to do in parallel
- When developing, do it in agile style to avoid extra wating for testing already-working units. In some cases, you can 
- Sleeps should not be longer than 60s. If there are long tasks, monitor the progress no longer than every 45s.
- Shell is available but the Cursor shell tool sometimes breaks a lot. use shell directly
- Do not use plan mode. All can be done with todos
- code must be efficient under the available resources.
- For ML: Monitor all resources between sleeps using top and nvidia-smi, to make sure we fully utilize all resources: 100% gpu usage, by making cpu and i/o not the bottleneck. optimize the code to be never cpu-bounded, but gpu-bounded. if one calculation must be cpu-bounded, use multiprocess to utlize all cores.
- print or log in code periods for monitor.
- logs should be saved to a log file to avoid conda run buffering. do not use conda run, use the python interpreter instead. e.g. use pytorch lightning to save logs. install with --no--deps to not interrupt env's torch version.
- for python software development, use uv, and .venv in the project dir.