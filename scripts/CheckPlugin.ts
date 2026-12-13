import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
    command: 'node',
    args: [new URL('../plugin/server/Mcp.mjs', import.meta.url).pathname],
});
const client = new Client({ name: 'check-plugin', version: '1.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
console.log(`tools: ${tools.map((tool) => tool.name).join(', ')}`);
await client.close();
