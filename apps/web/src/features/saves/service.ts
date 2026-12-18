import type {SaveSlot} from '@guanwo/domain';import {request} from '../api/client';
export const saves={list:(id:string)=>request<SaveSlot[]>(`/api/v1/characters/${id}/saves`),create:(id:string,name:string)=>request<SaveSlot>(`/api/v1/characters/${id}/saves`,'POST',{name}),restore:(id:string,saveId:string)=>request<any>(`/api/v1/characters/${id}/saves/${saveId}/restore`,'POST',{confirm:true})};
