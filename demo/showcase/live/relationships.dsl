    portal -> api "Reads booking status" "HTTPS/JSON" {
      properties {
        "d.interaction" "sync"
        "d.idempotent" "yes"
      }
    }
    escalations -> api "Reports escalation status" "Azure Service Bus" {
      properties {
        "d.interaction" "async"
        "d.delivery" "at-least-once"
        "d.idempotent" "yes"
      }
    }
