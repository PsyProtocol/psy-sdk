import type { PsyConfig } from "@psy-protocol/psy-sdk";
import config from "../../../../../../psy-genesis/config.json";

const { networks, defaultNetwork }: PsyConfig = config;
export const networkConfig = networks[defaultNetwork];
