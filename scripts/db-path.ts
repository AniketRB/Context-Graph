import { defaultDbPath } from '@contextgraph/database';
console.log(process.env.CONTEXTGRAPH_DB || defaultDbPath());
