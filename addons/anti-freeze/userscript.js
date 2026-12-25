import { setPaused, setup, addAntiFreezeResetCallback } from "../debugger/module.js";

// https://github.com/scratchfoundation/scratch-vm/blob/bb352913b57991713a5ccf0b611fda91056e14ec/src/engine/thread.js#L198
const STATUS_RUNNING = 0;
const STATUS_PROMISE_WAIT = 1;
const STATUS_YIELD = 2;
const STATUS_YIELD_TICK = 3;
const STATUS_DONE = 4;

export default async function ({ addon, console, msg }) {
  setup(addon);

  let vm = addon.tab.traps.vm;

  let timeout = 0;

  let unpauserID = null;

  function resetTimeout() {
    timeout = Date.now() + addon.settings.get("anti_freeze_timeout") * 1000;
  }
  addAntiFreezeResetCallback(resetTimeout);

  function interruptIfTimedOut() {
    if(addon.self.disabled) return;

    const now = Date.now();
    if(now > timeout) {
      setPaused(true, {hidden: true});

      if(unpauserID) clearTimeout(unpauserID);
      unpauserID = setTimeout(function() {
        unpauserID = null;
        setPaused(false, {hidden: true});
      }, 0);
    }
  }

  let originalStepThreads = vm.runtime.sequencer.stepThreads;
  vm.runtime.sequencer.stepThreads = function(...args) {
    resetTimeout();
    return originalStepThreads.apply(this, args)
  };

  let originalStepThread = vm.runtime.sequencer.stepThread;
  vm.runtime.sequencer.stepThread = function(...args) {
    interruptIfTimedOut();
    const thread = args[0];
    if(thread.status === STATUS_PROMISE_WAIT) {
      // if it became paused, cancel stepping the thread
      return;
    }
    originalStepThread.apply(this, args);
  };

  let originalStepToProcedure = vm.runtime.sequencer.stepToProcedure;
  vm.runtime.sequencer.stepToProcedure = function(...args) {
    originalStepToProcedure.apply(this, args);
    const thread = args[0];
    if(thread.status === STATUS_RUNNING) {
      // only try to pause when it doesn't yield, as resuming will start with this thread
      interruptIfTimedOut();
    }
  };
}
