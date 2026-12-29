workspace "Fares agent assurance experiment" {
  model {
    fares = softwareSystem "Fares Platform" {
      surcharge = container "Surcharge Engine" "Mock quote preview" "F#"
      api = container "Fares API" "Mock booking commit" ".NET"
      assistant = container "Booking Assistant" "Proposes a booking; never calls a real service in this experiment" "Agent harness" {
        tags "Agent"
        properties {
          "d.agent.autonomy" "approve-writes"
          "d.agent.maxSteps" "6"
        }
      }
    }
    assistant -> surcharge "Preview quote" "Mock" {
      properties {
        "d.tool.effect" "read"
        "d.approval" "none"
      }
    }
    assistant -> api "Commit booking" "Mock" {
      properties {
        "d.tool.effect" "irreversible"
        "d.approval" "human"
      }
    }
  }
}
