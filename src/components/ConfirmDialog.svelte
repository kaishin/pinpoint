<script lang="ts">
  interface Props {
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let {open, title, message, confirmLabel, onConfirm, onCancel}: Props = $props();
  let dialogEl: HTMLDialogElement | undefined = $state();

  $effect(() => {
    const el = dialogEl;
    if (!el) {
      return;
    }
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  });
</script>

<dialog
  bind:this={dialogEl}
  class="confirm-dialog"
  oncancel={(e) => {
    e.preventDefault();
    onCancel();
  }}
  onclick={(e) => {
    if (e.target === dialogEl) {
      onCancel();
    }
  }}
>
  <h3>{title}</h3>
  <p>{message}</p>
  <div class="dialog-actions">
    <button type="button" class="btn" onclick={onCancel}>Cancel</button>
    <button type="button" class="btn btn-danger confirm-btn" onclick={onConfirm}>
      {confirmLabel}
    </button>
  </div>
</dialog>

<style>
  .confirm-dialog {
    width: min(380px, calc(100vw - 32px));
    padding: 18px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--bg-panel);
    color: var(--text);
  }

  .confirm-dialog::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }

  h3 {
    margin: 0 0 8px;
    font-size: 15px;
    font-weight: 600;
  }

  p {
    margin: 0 0 18px;
    color: var(--text-muted);
    font-size: 13px;
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .confirm-btn {
    background: var(--danger);
    border-color: var(--danger);
    color: #ffffff;
  }

  .confirm-btn:hover {
    background: var(--danger-hover);
    border-color: var(--danger-hover);
    color: #ffffff;
  }
</style>
