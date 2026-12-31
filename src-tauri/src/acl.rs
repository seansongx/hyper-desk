use serde_json::Value;
use std::{
    net::{Ipv4Addr, SocketAddr, TcpStream},
    sync::Mutex,
    time::{Duration, Instant},
};
use uuid::Uuid;

const PLAN_TTL: Duration = Duration::from_secs(120);

#[derive(PartialEq, Eq)]
pub enum PlanAction {
    Apply(Vec<(Ipv4Addr, u16)>, bool),
    Clear,
}

struct Plan {
    id: Uuid,
    action: PlanAction,
    hash: String,
    created_at: Instant,
}

#[derive(Default)]
pub struct PlanStore(Mutex<Option<Plan>>);

impl PlanStore {
    pub fn store(&self, id: Uuid, action: PlanAction, hash: String) {
        *self.0.lock().unwrap() = Some(Plan {
            id,
            action,
            hash,
            created_at: Instant::now(),
        });
    }

    pub fn take_matching(&self, id: Uuid, expected: PlanAction) -> Result<String, String> {
        let plan = self.0.lock().unwrap().take().ok_or("请重新预览")?;
        if plan.id != id || plan.action != expected || plan.created_at.elapsed() > PLAN_TTL {
            return Err("预览已失效，请重新预览".into());
        }
        Ok(plan.hash)
    }
}

pub fn probe(ip: Ipv4Addr, port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from((ip, port)), Duration::from_secs(3)).is_ok()
}

pub fn probe_all(targets: &[(Ipv4Addr, u16)]) -> Value {
    let mut map = serde_json::Map::new();
    for (ip, port) in targets {
        if *port > 0 {
            map.insert(format!("{ip}:{port}"), Value::Bool(probe(*ip, *port)));
        }
    }
    Value::Object(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_store_enforces_match_and_single_use() {
        let store = PlanStore::default();
        let id = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let targets = vec![(Ipv4Addr::new(1, 1, 1, 1), 8388)];

        assert!(store
            .take_matching(id, PlanAction::Apply(targets.clone(), true))
            .is_err());

        store.store(
            id,
            PlanAction::Apply(targets.clone(), true),
            "hash-1".into(),
        );
        assert!(store.take_matching(id, PlanAction::Clear).is_err());
        assert!(store
            .take_matching(id, PlanAction::Apply(targets.clone(), false))
            .is_err());
        assert!(store
            .take_matching(id, PlanAction::Apply(targets.clone(), true))
            .is_err());

        store.store(
            id,
            PlanAction::Apply(targets.clone(), true),
            "hash-2".into(),
        );
        assert_eq!(
            store
                .take_matching(id, PlanAction::Apply(targets, true))
                .unwrap(),
            "hash-2"
        );
    }
}
