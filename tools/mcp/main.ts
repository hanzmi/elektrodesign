import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { projectServer } from './server';
async function start() {
  const server = await projectServer(process.argv[2] ?? '', process.argv[3]);
  await server.connect(new StdioServerTransport());
}
start().catch(() => {
  console.error('ElektroDesign MCP — zkontrolujte cestu k projektu a platnost souboru .edc.');
  process.exitCode = 1;
});
