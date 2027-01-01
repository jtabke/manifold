import type { EngineClient } from "./client.ts";
import type { Command } from "./generated/index.ts";
import actuatorDriveCommands from "./presets/actuator-drive.json";
import droneEvtolCommands from "./presets/drone-evtol.json";
import fullOutpostCommands from "./presets/full-outpost.json";
import lunarBaseCommands from "./presets/lunar-base.json";

function seedPreset(engine: EngineClient, summary: string, commands: unknown): void {
  engine.dispatch({ expectedRevision: engine.revision(), summary, commands: commands as Command[] });
}
export function seedDroneEvtol(engine: EngineClient): void { seedPreset(engine, "Seed eVTOL Quadrotor Sizing Studio", droneEvtolCommands); }
export function seedLunarBase(engine: EngineClient): void { seedPreset(engine, "Seed Lunar South Pole Base trade study", lunarBaseCommands); }
export function seedFullOutpost(engine: EngineClient): void { seedPreset(engine, "Seed 22-card 5-subsystem Lunar South Pole Outpost", fullOutpostCommands); }
export function seedActuatorDrive(engine: EngineClient): void { seedPreset(engine, "Seed Robotics Harmonic Actuator Drive trade study", actuatorDriveCommands); }
