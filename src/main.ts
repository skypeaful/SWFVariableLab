import { AVMPlayer } from '@awayfl/awayfl-player';
<<<<<<< HEAD
import { AVM1Object } from '@awayfl/avm1';
import { ASObject, Settings as AVM2Settings } from '@awayfl/avm2';
import { installAwayFLHooks } from './vm-hooks.js';

// Disable compile-time shortcuts that bypass some trait metadata checks.
// AVM2 JIT may still emit direct `$Bg...` field access; vm-hooks wraps those
// fields with accessors after the runtime object becomes reachable.
AVM2Settings.CHEK_TRAIT_GET_CALL = false;
AVM2Settings.CHEK_TRAIT_FIND_PROP = false;
AVM2Settings.CHEK_TRAIT_SET = false;

const vmHooks = installAwayFLHooks({
  AVM1Object,
  ASObject,
  avm2Settings: AVM2Settings
});

(window as any).SWFVariableLabHooks = vmHooks;

// AwayFL's debug adapter exposes the active player through
// window._AWAY_DEBUG_PLAYER_ and sets _AWAY_DEBUG_STORAGE after AVM init.
// This subclass provides a stable class for the SWF Variable Lab host.
class SWFVariableLabPlayer extends AVMPlayer {
  constructor(gameConfig: any) {
    super(gameConfig);
    (window as any).__SWF_VARIABLE_LAB_PLAYER__ = this;
  }

  protected onAVMAvailable(event: any) {
    super.onAVMAvailable(event);
    window.dispatchEvent(new CustomEvent('swflab:avm-ready', {
      detail: { version: event?.avmVersion, player: this }
    }));
  }
}

(window as any).AVMPlayerClass = SWFVariableLabPlayer;
=======

// Keep AwayFL's AVM1/AVM2 implementation untouched.
// SWF Variable Lab inspects runtime objects only after an explicit scan action;
// it does not patch AVM prototypes, JIT fields, traits, or VM settings.
(window as any).AVMPlayerClass = AVMPlayer;
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
(window as any).SWFVariableLabRuntime = {
  name: 'AwayFL Player',
  package: '@awayfl/awayfl-player',
  version: '0.2.56',
<<<<<<< HEAD
  hooks: vmHooks.status()
=======
  instrumentation: 'disabled',
  note: 'Native AwayFL execution; manual read-only reflection until the user edits a value.'
>>>>>>> c3bc917 (Remove invasive AwayFL hooks and optimize runtime scanning)
};
