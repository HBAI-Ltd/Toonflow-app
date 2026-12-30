export function hasActiveTasks(): boolean;
export function canProbeDuration(): Promise<boolean>;
export function hasRunningTasks(projectId: string): Promise<boolean>;
export function removeProjectTasks(projectId: string): Promise<void>;
