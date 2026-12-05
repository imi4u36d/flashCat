// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! Per-conversation permission modes. A mode decides what
//! `tools::request_approval` may run on its own: `default` asks every time,
//! `autonomous` lets ordinary writes and page interactions through but still
//! asks before a destructive step, `full` runs everything. The modes only
//! remove the approval dialog. The workspace fence, the "cannot delete the
//! workspace itself" rule and the page sandbox hold in all three.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum PermissionMode {
    #[default]
    Default,
    Autonomous,
    Full,
}

impl PermissionMode {
    /// Whether a request runs without showing the approval dialog.
    pub fn auto_approves(self, danger: bool) -> bool {
        match self {
            Self::Default => false,
            Self::Autonomous => !danger,
            Self::Full => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn modes_round_trip_through_their_wire_names() {
        for (wire, mode) in [
            ("default", PermissionMode::Default),
            ("autonomous", PermissionMode::Autonomous),
            ("full", PermissionMode::Full),
        ] {
            assert_eq!(serde_json::to_value(mode).unwrap(), wire);
            let parsed: PermissionMode = serde_json::from_value(json!(wire)).unwrap();
            assert_eq!(parsed, mode);
        }
        assert_eq!(PermissionMode::default(), PermissionMode::Default);
    }

    #[test]
    fn unknown_modes_are_rejected_rather_than_treated_as_full() {
        assert!(serde_json::from_value::<PermissionMode>(json!("yolo")).is_err());
    }

    #[test]
    fn autonomous_keeps_the_dialog_for_destructive_calls_only() {
        assert!(!PermissionMode::Default.auto_approves(false));
        assert!(!PermissionMode::Default.auto_approves(true));
        assert!(PermissionMode::Autonomous.auto_approves(false));
        assert!(!PermissionMode::Autonomous.auto_approves(true));
        assert!(PermissionMode::Full.auto_approves(false));
        assert!(PermissionMode::Full.auto_approves(true));
    }
}
