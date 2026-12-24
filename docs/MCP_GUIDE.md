# MCP Server Guide — LLM & XR Control for sEMG Acquisition

`semg-acquisition` exposes a full **Model Context Protocol (MCP)** interface so any LLM assistant (Antigravity, Claude Desktop, Cursor, Gemini CLI, VS Code) or LAN XR system can inspect hardware, control recordings, audit signal quality, and toggle settings safely.

## Transports

1. **Streamable HTTP (built into Next.js):** `http://127.0.0.1:3000/api/mcp`
   - **Localhost (`127.0.0.1` / `::1`):** Accessible without a token.
   - **LAN / XR Headsets:** Set `MCP_API_KEY="your-secret"` in `.env` and send `Authorization: Bearer your-secret`.
2. **stdio (`npm run mcp` / `node mcp/server.mjs`):**
   - Bridges desktop MCP clients directly to the running web app's `/api/mcp` endpoint so live Participant Screen state and active session tracking stay in sync.

## Desktop LLM Client Configuration (`mcp_config.json` / `claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "semg-acquisition": {
      "command": "node",
      "args": ["C:/Projects/semg/semg-acquisition/mcp/server.mjs"],
      "env": {
        "SEMG_MCP_URL": "http://127.0.0.1:3000/api/mcp"
      }
    }
  }
}
```

Or connect directly via Streamable HTTP if your client supports HTTP MCP URLs:

```json
{
  "mcpServers": {
    "semg-acquisition": {
      "url": "http://127.0.0.1:3000/api/mcp"
    }
  }
}
```

## Available Tools (20)

- **Hardware & Bridge:** `get_hardware_status`, `list_bridge_devices`, `start_stop_bridge`, `connect_bridge`, `disconnect_bridge`, `set_bridge_channels`
- **Gestures, Config & Settings:** `list_gestures`, `list_configs`, `set_active_config`, `get_app_settings`, `update_app_settings`
- **Session Control:** `get_active_session`, `list_sessions`, `create_session_batch`, `control_session`, `cancel_session` *(requires `confirm: true`)*
- **Audit, Signals & Docs:** `audit_participant`, `get_session_signal_summary`, `preview_physionet_export`, `merge_participants` *(supports `dryRun`, requires `confirm: true`)*, `read_documentation`

## Resources & Prompts

- **Resources:** `semg://status/live`, `semg://gestures`, `semg://configs`, `semg://settings`, `semg://docs/{lang}/{doc}`
- **Prompts:** `preflight_recording_check`, `audit_participant_quality`
