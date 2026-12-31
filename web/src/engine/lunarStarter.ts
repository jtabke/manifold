import type { EngineClient } from "./client.ts";
import type { Command } from "./generated/index.ts";
import actuatorDriveCommands from "./presets/actuator-drive.json";
import fullOutpostCommands from "./presets/full-outpost.json";
import lunarBaseCommands from "./presets/lunar-base.json";

function seedPreset(engine: EngineClient, summary: string, commands: unknown): void {
  engine.dispatch({
    expectedRevision: engine.revision(),
    summary,
    commands: commands as Command[],
  });
}

/** 4-card Lunar South Pole Base architecture study (FSP + Solar + Bus + Radiator + 3 Cases). */
export function seedLunarBase(engine: EngineClient): void {
  seedPreset(engine, "Seed Lunar South Pole Base trade study", lunarBaseCommands);
}

/** 22-card, 5-subsystem Lunar South Pole Outpost architecture for semantic zoom & Pareto exploration. */
export function seedFullOutpost(engine: EngineClient): void {
  seedPreset(engine, "Seed 22-card 5-subsystem Lunar South Pole Outpost", fullOutpostCommands);
}

/** 6-card Robotics Harmonic Actuator Drive trade study showcasing inline CSV lookup() & affine °C thermal stack. */
export function seedActuatorDrive(engine: EngineClient): void {
  seedPreset(engine, "Seed Robotics Harmonic Actuator Drive trade study", actuatorDriveCommands);
}
