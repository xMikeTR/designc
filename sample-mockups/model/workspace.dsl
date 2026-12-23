workspace "Bordereaux" {
  model {
    uw = person "Underwriter" {
      properties {
        "d.zone" "corporate"
      }
    }
    bx = softwareSystem "Bordereaux app" {
      properties {
        "d.zone" "platform"
      }
      portal = container "BordereauxPortal" "Underwriters browse and filter bordereaux" "React" {
        tags "UI"
        properties {
          "d.instances" "2"
          "d.availability" "0.999"
        }
      }
      api = container "Bordereaux API" "Serves bordereaux and premium totals" ".NET 8" {
        properties {
          "d.instances" "2"
          "d.availability" "0.999"
        }
      }
    }
    uw -> portal "Browses bordereaux" "HTTPS" {
      properties {
        "d.interaction" "sync"
        "d.encrypted" "yes"
        "d.authenticated" "yes"
      }
    }
    portal -> api "Reads bordereaux" "HTTPS" {
      properties {
        "d.interaction" "sync"
        "d.encrypted" "yes"
        "d.authenticated" "yes"
      }
    }
  }
}
