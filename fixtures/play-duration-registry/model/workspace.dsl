workspace "Price Desk (Play: slow calculations)" {
  model {
    clerk = person "Clerk" {
      properties {
        "d.active" "08:00-18:00"
      }
    }
    shop = softwareSystem "Price Desk" {
      ui = container "Desk UI" "Screen where the clerk asks for a price or starts a rebuild" "React"
      rates = container "Rates API" "Quick lookups of the rate list" ".NET"
      quote = container "Quote API" "Works out one price with a stored procedure" ".NET"
      rebuild = container "Price Rebuild" "Rebuilds every price" "Stored procedure" {
        properties {
          "d.kind" "job"
          "d.schedule" "on demand"
          "d.duration" "20..90"
          "d.slots" "4"
        }
      }
      wh = container "Warehouse" "Rate tables and the price stored procedures" "Snowflake"
    }
    clerk -> ui "opens the desk"
    ui -> rates "Reads the rate list"
    rates -> wh "Reads rates"
    ui -> quote "Asks for a price"
    quote -> wh "Calculates one price" {
      properties {
        "d.duration" "20..90"
        "d.timeout" "120000"
      }
    }
    ui -> rebuild "Starts a rebuild"
    rebuild -> wh "Rebuilds prices"
    ui -> rates "Asks whether the rebuild is done" {
      properties {
        "d.notify" "poll"
        "d.poll.interval" "10"
      }
    }
  }
  views {
    systemContext shop { include * autolayout lr }
    container shop { include * autolayout lr }
  }
}
