require('dotenv').config({ path: '../../.env.base' });
const { runDeadlineMonitor } = require('./deadline-monitor');
console.log("Chalinke Escrow Deadline Monitor and Service started.");
console.log("Monitoring escrows using wallet from .env.base...");
// The cron job inside deadline-monitor.js keeps the process running.
