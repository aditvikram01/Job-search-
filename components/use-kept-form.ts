"use client";

import { useActionState, useTransition, type FormEvent } from "react";

/**
 * Like useActionState, but the form keeps what she typed after submitting.
 * (A plain `<form action>` resets every field once the action finishes,
 * which wipes her input when validation fails.)
 */
export function useKeptForm<S>(action: (prev: S | null, fd: FormData) => Promise<S>) {
  const [state, run, actionPending] = useActionState(action, null);
  const [transitionPending, start] = useTransition();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    start(() => run(fd));
  };
  return { state, onSubmit, pending: actionPending || transitionPending };
}
