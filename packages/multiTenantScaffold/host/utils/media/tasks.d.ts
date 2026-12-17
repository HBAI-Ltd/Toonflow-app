export function hasActiveTasks(): boolean;
export function hasRunningTasks(projectId: string): Promise<boolean>;
export function removeProjectTasks(projectId: string): Promise<void>;
