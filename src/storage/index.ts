import { isTauri } from '@tauri-apps/api/core';
import { appStorage } from './app-storage.ts';
import { browserStorage } from './browser-storage.ts';

export const storage = isTauri() ? appStorage : browserStorage;
