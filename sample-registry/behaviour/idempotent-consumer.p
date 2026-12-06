// A consumer is handed the same message id twice (at-least-once delivery). AtMostOnceEffect: one effect per id.
// tcIdempotent should pass (the consumer remembers ids), tcNoDedupe should fail (it applies the message both times).
type tDelivery = (id: int, amount: int);

event eDeliver: tDelivery;
event eEffectApplied: int;

machine Consumer {
  var seen: set[int];
  var dedupe: bool;

  start state Init {
    entry (mode: bool) { dedupe = mode; goto Serving; }
  }
  state Serving {
    on eDeliver do (m: tDelivery) {
      if (dedupe && (m.id in seen)) { return; }
      seen += (m.id);
      announce eEffectApplied, m.id;
    }
  }
}

machine Redeliverer {
  start state Init {
    entry (target: machine) {
      send target, eDeliver, (id = 1, amount = 5);
      send target, eDeliver, (id = 1, amount = 5);
    }
  }
}

spec AtMostOnceEffect observes eEffectApplied {
  var applied: set[int];
  start state Watching {
    on eEffectApplied do (id: int) {
      assert !(id in applied), format("message {0} had its effect applied twice", id);
      applied += (id);
    }
  }
}

machine DedupingSetup {
  start state Init { entry {
    var c: machine;
    c = new Consumer(true);
    new Redeliverer(c);
  } }
}
machine NoDedupeSetup {
  start state Init { entry {
    var c: machine;
    c = new Consumer(false);
    new Redeliverer(c);
  } }
}

test tcIdempotent [main = DedupingSetup]: assert AtMostOnceEffect in { DedupingSetup, Consumer, Redeliverer };
test tcNoDedupe [main = NoDedupeSetup]: assert AtMostOnceEffect in { NoDedupeSetup, Consumer, Redeliverer };
