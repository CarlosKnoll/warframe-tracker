import { state } from './state.js';
import { toggleTask, removeCustomTask } from './loader.js';
import { tf } from './helpers.js';

// Both the tile and the task detail dialog use the same completion flow.
const pending = new Set();

function askToDelete() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'tasks-delete-dialog';
    const message = document.createElement('p');
    message.textContent = tf('tabs.tasks.ui.custom.delete_prompt', 'Task completed. Delete this task?');
    const actions = document.createElement('div');
    actions.className = 'tasks-delete-dialog-actions';
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.textContent = tf('tabs.tasks.ui.custom.keep', 'Keep task');
    keep.onclick = () => dialog.close('keep');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = tf('tabs.tasks.ui.custom.delete', 'Delete task');
    remove.onclick = () => dialog.close('delete');
    actions.append(keep, remove);
    dialog.append(message, actions);
    dialog.addEventListener('keydown', e => {
      if (e.key === 'Escape') e.stopPropagation();
    });
    dialog.addEventListener('close', () => {
      const confirmed = dialog.returnValue === 'delete';
      dialog.remove();
      resolve(confirmed);
    }, { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
    keep.focus();
  });
}

// Returns true when the task was deleted.
export async function toggleTaskWithPrompt(taskId) {
  if (pending.has(taskId)) return false;
  pending.add(taskId);
  try {
    await toggleTask(taskId);
    const task = state.tasks.find(t => t.id === taskId);
    if (task?.custom && task.tier === 'none' && task.checked && await askToDelete()) {
      await removeCustomTask(taskId);
      return true;
    }
    return false;
  } finally {
    pending.delete(taskId);
  }
}
