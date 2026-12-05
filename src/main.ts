import { AVMPlayer } from '@awayfl/awayfl-player';

// Keep AwayFL's AVM1/AVM2 implementation untouched.
// SWF Variable Lab inspects runtime objects only after an explicit scan action;
// it does not patch AVM prototypes, JIT fields, traits, or VM settings.
(window as any).AVMPlayerClass = AVMPlayer;
(window as any).SWFVariableLabRuntime = {
  name: 'AwayFL Player',
  package: '@awayfl/awayfl-player',
  version: '0.2.56',
  instrumentation: 'disabled',
  note: 'Native AwayFL execution; manual read-only reflection until the user edits a value.'
};
