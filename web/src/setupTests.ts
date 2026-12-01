import { configure } from "@testing-library/react";
// Adds DOM matchers like toBeInTheDocument() to Jest's expect.
import "@testing-library/jest-dom/jest-globals";

// Render in StrictMode like main.tsx does, so tests catch effect cleanup bugs.
configure({ reactStrictMode: true });

// jsdom has no showModal() or close() on <dialog>. These open and close it
// and fire "close" as browsers do, without a browser's focus trap or backdrop.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.removeAttribute("open");
  this.dispatchEvent(new Event("close"));
};
