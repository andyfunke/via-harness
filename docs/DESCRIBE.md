# Via

Use Via in process with endpoints.open, with a call file VIA_CALL=calls.json, or from an extension granted call:<endpoint>. Example call file: {"calls":[{"name":"sources.list","args":{}}]}.

## Endpoints

- `chats.list`: List chats
- `chats.get`: Get one chat
- `chats.create`: Create a chat
- `chats.update`: Update a chat
- `chats.delete`: Delete a chat
- `chats.search`: Search chats
- `chats.send`: Send a chat message and wait
- `chats.retry`: Retry the last chat reply
- `chats.stop`: Stop a chat reply
- `providers.list`: List providers
- `models.find`: Find models at an address
- `models.list`: List saved models
- `models.save`: Save a model
- `models.delete`: Delete a model
- `models.setDefault`: Set the default model
- `projects.list`: List projects
- `projects.get`: Get one project
- `projects.create`: Create a project
- `projects.update`: Update a project
- `projects.delete`: Delete a project
- `projects.removeFile`: Remove a project file
- `projects.addFiles`: Add files to a project
- `folders.list`: List folders
- `folders.create`: Create a folder
- `folders.rename`: Rename a folder
- `folders.delete`: Delete a folder
- `files.add`: Add a file to the object store
- `sources.inspectSkill`: Inspect a skill folder
- `sources.inspectMcp`: Inspect an MCP server
- `sources.approve`: Approve a source preview
- `sources.list`: List sources
- `sources.remove`: Remove a source
- `sources.setEnabled`: Switch a source or station
- `sources.setBoxDistro`: Set the WSL distro
- `stations.setPorts`: Confirm station ports
- `stations.proposePorts`: Propose names for unconfirmed ports
- `stations.try`: Try a station once
- `pipes.list`: List pipes
- `pipes.check`: Check a pipe
- `pipes.save`: Save a pipe
- `pipes.delete`: Delete a pipe
- `pipes.run`: Run a pipe and wait
- `runs.get`: Get a run
- `runs.stop`: Stop a run
- `telemetry.status`: Read the telemetry setting
- `telemetry.configure`: Change the telemetry setting
- `telemetry.read`: Read telemetry events
- `db.schema`: List database tables
- `db.read`: Read rows from one table
- `via.describe`: Describe Via

## Possibilities

- List the chats
- Start a chat and send a message
- Save a local model
- Add a skill and try its station
- Add an MCP server
- Save and run a pipe
- Check a pipe before saving
- Read what was recorded
- Look at the database tables
- Describe the app again
- Switch a station off
