workspace "Shop Orders (Play: rows and long jobs)" {
  model {
    clerk = person "Clerk" {
      properties {
        "d.active" "08:00-18:00"
      }
    }
    shop = softwareSystem "Orders Platform" {
      ui = container "Orders UI" "Grid where rows are dropped and imports are started" "React" {
        properties {
          "d.latency.max" "20"
        }
      }
      api = container "Orders API" "Import endpoint; calls the warehouse stored procedure" ".NET" {
        properties {
          "d.latency.max" "30"
          "d.instances" "2"
        }
      }
      wh = container "Orders Warehouse" "Stored procedures for orders" "Snowflake" {
        properties {
          "d.instances" "1"
          "d.latency.max" "200"
        }
      }
      nightly = container "Nightly Order Import" "Reloads the order history; runs 5 to 10 minutes" "Scheduled job"
    }
    clerk -> ui "drops rows, starts imports"
    ui -> api "Imports one dropped row" {
      properties {
        "d.calls" "per-item"
        "d.items" "1..5000"
        "d.fanout" "sequential"
      }
    }
    ui -> api "Asks whether the import is done" {
      properties {
        "d.notify" "poll"
        "d.poll.interval" "10"
      }
    }
    api -> wh "Calls the import stored procedure"
    nightly -> wh "Loads order history"
  }
  views {
    systemContext shop { include * autolayout lr }
    container shop { include * autolayout lr }
  }
}
