import { Command } from "commander";
import { VERSION } from "./version.js";

const program = new Command();
program.name("agentverdict").description("Acceptance receipts for AI coding agents").version(VERSION);
program.parse();
