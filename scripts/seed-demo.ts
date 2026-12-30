// Loads the clearly-labelled demo project into your database (also available from the UI).
import { Db, defaultDbPath } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { seedDemo } from '../apps/server/src/demo.ts';
const db = new Db(process.env.CONTEXTGRAPH_DB || defaultDbPath());
const r = await seedDemo(new Engine(db));
console.log(r.created ? `Demo project created: ${r.project.name}` : 'Demo project already exists.');
db.close();
