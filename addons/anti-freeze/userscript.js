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

  let timeoutTime = 0;
  let didTimeOut = false;

  let unpauserID = null;

  function resetTimeout() {
    timeoutTime = Date.now() + addon.settings.get("anti_freeze_timeout") * 1000;
    didTimeOut = false;
  }
  addAntiFreezeResetCallback(resetTimeout);

  function checkIfTimedOut() {
    if(Date.now() > timeoutTime) didTimeOut = true;
  }
  function interruptIfTimeoutFlagSet() {
    if(addon.self.disabled || !didTimeOut) return;

    document.body.classList.add("sa-project-interrupted");
    setPaused(true, {hidden: true});

    if(unpauserID) clearTimeout(unpauserID);
    unpauserID = setTimeout(function() {
      unpauserID = null;
      setPaused(false, {hidden: true});
      if(!didTimeOut) document.body.classList.remove("sa-project-interrupted");
    }, 0);
  }

  let originalStepThreads = vm.runtime.sequencer.stepThreads;
  vm.runtime.sequencer.stepThreads = function(...args) {
    resetTimeout();
    return originalStepThreads.apply(this, args)
  };

  let originalStepThread = vm.runtime.sequencer.stepThread;
  vm.runtime.sequencer.stepThread = function(...args) {
    interruptIfTimeoutFlagSet();
    const thread = args[0];
    if(thread.status === STATUS_PROMISE_WAIT) {
      // if it became paused, cancel stepping the thread
      return;
    }
    originalStepThread.apply(this, args);
    // check this at the end so that always at least 1 thread is processed,
    // even if paused in browser devtools between the reset and the stepThread call
    checkIfTimedOut();
  };

  let originalStepToProcedure = vm.runtime.sequencer.stepToProcedure;
  vm.runtime.sequencer.stepToProcedure = function(...args) {
    originalStepToProcedure.apply(this, args);
    const thread = args[0];
    if(thread.status === STATUS_RUNNING) {
      // only try to pause when it doesn't yield, as resuming will start with this thread
      checkIfTimedOut();
      interruptIfTimeoutFlagSet();
    }
  };
}
