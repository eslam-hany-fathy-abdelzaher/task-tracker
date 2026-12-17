export type TaskStatus = 'pending' | 'completed';

export interface Task {
  id: number;
  title: string;
  description: string;
  status: TaskStatus;
  created_at: string;
}

export type TaskFilter = 'all' | 'pending' | 'completed';
